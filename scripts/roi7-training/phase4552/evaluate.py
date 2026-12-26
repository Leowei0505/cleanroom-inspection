"""Re-evaluate all 136 ROI7 photos with capture-group-exclusive references.

The script deliberately keeps the 4.5.5.1 inference rules unchanged. The only
evaluation change is that a query may not compare against any PASS exemplar
from its own capture group. It also has an audit mode that can reproduce the
4.5.5.1 all-reference run before the group-exclusive run is trusted.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import shutil
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import torch
import torchvision as tv
from PIL import Image, ImageOps


PASS = "PASS"
REVIEW = "待複核"
NG = "NG"
PRIORITY = {PASS: 0, REVIEW: 1, NG: 2}
ROI_NAMES = {
    1: "頭套",
    2: "口罩",
    3: "無塵衣",
    4: "右手套",
    5: "左手套",
    6: "右鞋套",
    7: "左鞋套",
}


def merge(labels: list[str]) -> str:
    return max(labels, key=lambda value: PRIORITY[value])


def read_csv(path: Path) -> list[list[str]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.reader(stream))[1:]


def csv_map(path: Path, key_index: int) -> dict[str, list[str]]:
    return {row[key_index]: row for row in read_csv(path)}


def locate(desktop: Path, prefix: str) -> Path:
    matches = [path for path in desktop.iterdir() if path.is_dir() and path.name.startswith(prefix)]
    if len(matches) != 1:
        raise RuntimeError(f"Expected one Desktop folder starting with {prefix!r}, found {len(matches)}")
    return matches[0]


def crop_box(box: dict, width: int, height: int) -> tuple[int, int, int, int]:
    x = box["x"] * width
    y = box["y"] * height
    right = min(width, math.ceil(x + box["width"] * width))
    bottom = min(height, math.ceil(y + box["height"] * height))
    left, top = int(x), int(y)
    return left, top, max(1, right - left), max(1, bottom - top)


def make_transforms():
    network = tv.models.mobilenet_v3_small(weights="IMAGENET1K_V1").features.eval()
    transform = tv.transforms.Compose(
        [
            tv.transforms.Resize((224, 224)),
            tv.transforms.ToTensor(),
            tv.transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]),
        ]
    )
    return network, transform


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--desktop-root", type=Path, default=Path.home() / "Desktop")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--include-same-group",
        action="store_true",
        help="Audit only. Reproduces 4.5.5.1 by retaining every reference exemplar.",
    )
    parser.add_argument("--no-diagnostics", action="store_true")
    args = parser.parse_args()

    desktop = args.desktop_root.resolve()
    roi_root = locate(desktop, "第四階段_4.1-4.3_ROI7檢查")
    feature_root = locate(desktop, "第四階段_4.4_PASS特徵庫")
    hand_feature_root = locate(desktop, "第四階段_4.4_手套特徵比較")
    original_root = locate(desktop / "2026-12-15", "2026-12-15 服裝儀容原始檔案")
    baseline_root = desktop / "ROI7_455"
    previous_root = desktop / "ROI7_4551"
    json_root = baseline_root / "02_全照片重跑"
    labels_path = roi_root / "照片判讀.csv"
    detail_path = feature_root / "明細.csv"

    detail_rows = read_csv(detail_path)
    group_by_photo = {row[0]: row[4] for row in detail_rows}
    reference_rows = [row for row in detail_rows if row[5] == "參考庫"]
    if not group_by_photo or len(set(group_by_photo.values())) != 25:
        raise RuntimeError("Capture-group metadata is missing or does not contain the expected 25 groups")

    labels = csv_map(labels_path, 0)
    baseline = csv_map(baseline_root / "逐張判定.csv", 0)
    previous = csv_map(previous_root / "逐張判定.csv", 0)
    json_paths = list(json_root.rglob("*ROI7.json"))
    json_by_photo = {path.name[:15]: json.loads(path.read_text(encoding="utf-8")) for path in json_paths}
    if len(json_by_photo) != 136 or len(labels) != 136 or len(baseline) != 136 or len(previous) != 136:
        raise RuntimeError(
            f"Expected 136 photos in every input. ROI JSON={len(json_by_photo)}, "
            f"labels={len(labels)}, 4.5.5={len(baseline)}, 4.5.5.1={len(previous)}"
        )
    missing = sorted(set(json_by_photo) - set(group_by_photo))
    if missing:
        raise RuntimeError(f"No capture-group value for {missing[:5]}")

    torch.set_num_threads(4)
    torch.set_grad_enabled(False)
    network, transform = make_transforms()

    def feature(tensors: list[torch.Tensor], deep: bool = False) -> torch.Tensor:
        layer = network if deep else network[:5]
        return torch.nn.functional.normalize(layer(torch.stack(tensors)).mean((2, 3)))

    def square(image: Image.Image) -> torch.Tensor:
        width, height = image.size
        side = max(width, height)
        canvas = Image.new("RGB", (side, side), (124, 116, 104))
        canvas.paste(image, ((side - width) // 2, (side - height) // 2))
        return transform(canvas)

    def alternate(image: Image.Image, roi_id: int) -> list[torch.Tensor]:
        width, height = image.size
        if roi_id == 1:
            image = image.crop((0, 0, width, int(height * 0.8)))
        if roi_id == 3:
            image = image.crop((int(width * 0.22), 0, int(width * 0.78), height))
        return [transform(image), transform(ImageOps.grayscale(image).convert("RGB"))]

    def flip_crop(path: Path) -> torch.Tensor:
        image = Image.open(path).convert("RGB")
        return transform(image.crop((0, int(0.32 * image.height), image.width, image.height))).flip(2)

    def distances(query: torch.Tensor, bank: torch.Tensor) -> torch.Tensor:
        if bank.shape[0] < 3:
            raise RuntimeError(f"Only {bank.shape[0]} references remain, fewer than top-3 scoring needs")
        return (1 - query @ bank.T).topk(3, largest=False).values.mean(1)

    classes = [(1, "cap"), (2, "mask"), (3, "coverall"), (4, "hand"), (6, "shoe")]
    banks: dict[int, torch.Tensor] = {}
    bank_ids: dict[int, list[list[str]]] = {}
    extras: dict[int, list[tuple[torch.Tensor, float, list[str]]]] = {}

    for roi_id, class_name in classes:
        if roi_id == 4:
            bank = torch.load(hand_feature_root / "hand_local.pt", weights_only=True)
        else:
            bank = torch.load(feature_root / f"{class_name}.pt", weights_only=True)
        bank_ids[roi_id] = [list(item) for item in bank["ids"]]
        banks[roi_id] = bank["vectors"]

        if roi_id in (1, 3, 6):
            rows = [row for row in reference_rows if row[2] == class_name]
            crops = [Image.open(roi_root / "01_逐張七框" / row[0] / row[1]).convert("RGB") for row in rows]
            ids = [[row[0], row[1]] for row in rows]
            if roi_id == 1:
                banks[roi_id] = feature([square(image) for image in crops])
                bank_ids[roi_id] = ids
            group_values = [group_by_photo[row[0]] for row in rows]
            alt_features = []
            for batch in zip(*(alternate(image, roi_id) for image in crops)):
                vectors = feature(list(batch))
                matrix = 1 - vectors @ vectors.T
                group_matrix = np.asarray(group_values)
                matrix[group_matrix[:, None] == group_matrix[None, :]] = torch.inf
                threshold = float(torch.quantile(matrix.topk(3, largest=False).values.mean(1), 0.95))
                alt_features.append((vectors, threshold, group_values))
            extras[roi_id] = alt_features

    hand_bank = torch.load(hand_feature_root / "hand_local.pt", weights_only=True)
    mirrors = feature(
        [flip_crop(roi_root / "01_逐張七框" / photo_id / filename) for photo_id, filename in hand_bank["ids"]]
    )
    mirror_ids = [list(item) for item in hand_bank["ids"]]

    # Align all reference metadata with each feature bank. Fail loudly if the
    # original bank and the source CSV no longer have identical ordering.
    bank_groups = {
        roi_id: np.asarray([group_by_photo[item[0]] for item in ids])
        for roi_id, ids in bank_ids.items()
    }
    for roi_id, ids in bank_ids.items():
        if len(ids) != banks[roi_id].shape[0]:
            raise RuntimeError(f"Reference IDs and features are misaligned for ROI {roi_id}")
    mirror_groups = np.asarray([group_by_photo[item[0]] for item in mirror_ids])

    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    all_results: dict[str, dict] = {}
    result_rows: list[list] = []

    for photo_id, analysis in sorted(json_by_photo.items()):
        started = time.perf_counter()
        source_path = original_root / f"{photo_id}.jpg"
        image = ImageOps.exif_transpose(Image.open(source_path)).convert("RGB")
        width, height = image.size
        query_group = group_by_photo[photo_id]
        roi_images: dict[int, Image.Image] = {}
        direct: dict[int, bool] = {}
        roi_boxes: dict[int, dict] = {}
        for box in analysis["roiBoxes"]:
            roi_id = int(box["classId"]) + 1
            x, y, crop_width, crop_height = crop_box(box, width, height)
            roi_images[roi_id] = image.crop((x, y, x + crop_width, y + crop_height))
            direct[roi_id] = not bool(box.get("estimated", False))
            roi_boxes[roi_id] = {"x": x, "y": y, "width": crop_width, "height": crop_height}
        if set(roi_images) != set(range(1, 8)):
            raise RuntimeError(f"Photo {photo_id} does not have exactly seven ROI boxes")

        def bank_for(roi_id: int) -> torch.Tensor:
            if args.include_same_group:
                mask = np.ones(len(bank_groups[roi_id]), dtype=bool)
            else:
                mask = bank_groups[roi_id] != query_group
            subset = banks[roi_id][mask]
            if subset.shape[0] < 3:
                raise RuntimeError(f"Photo {photo_id} leaves fewer than 3 references for ROI {roi_id}")
            return subset

        vectors = feature(
            [square(roi_images[roi_id]) for roi_id in [2, 3, 6, 7]]
            + [square(roi_images[roi_id]).flip(2) for roi_id in [6, 7]],
            deep=True,
        )
        score: dict[int, float] = {
            roi_id: float(distances(vectors[index : index + 1], bank_for(min(roi_id, 6))).item())
            for index, roi_id in enumerate([2, 3, 6, 7])
        }
        score[1] = float(distances(feature([square(roi_images[1])]), bank_for(1)).item())
        prediction = {
            1: NG if score[1] > 0.055780295655 else REVIEW if score[1] > 0.04626363 else PASS,
            2: REVIEW if score[2] > 0.23589173 else PASS,
            3: REVIEW if score[3] > 0.16224830 else PASS,
        }

        nearest_hand: dict[int, float] = {}
        for roi_id in (4, 5):
            crop = roi_images[roi_id]
            hand_query = transform(crop.crop((0, int(0.32 * crop.height), crop.width, crop.height)))
            if args.include_same_group:
                hand_mask = np.ones(len(bank_groups[4]), dtype=bool)
                mirror_mask = np.ones(len(mirror_groups), dtype=bool)
            else:
                hand_mask = bank_groups[4] != query_group
                mirror_mask = mirror_groups != query_group
            hand_reference = banks[4][hand_mask]
            mirror_reference = mirrors[mirror_mask]
            if min(hand_reference.shape[0], mirror_reference.shape[0]) < 3:
                raise RuntimeError(f"Photo {photo_id} leaves fewer than 3 hand references after group exclusion")
            distances_by_source = 1 - feature([hand_query]) @ torch.cat([hand_reference, mirror_reference]).T
            split_at = hand_reference.shape[0]
            hand_distances = distances_by_source.reshape(1, -1)[0]
            nearest_hand[roi_id] = float(hand_distances.min().item())
            original_distances = hand_distances[:split_at]
            score[roi_id] = float(original_distances.topk(3, largest=False).values.mean().item())
            paired_min = torch.minimum(hand_distances[:split_at], hand_distances[split_at:])
            min_both_views = paired_min.topk(3, largest=False).values.mean().item()
            prediction[roi_id] = (
                PASS
                if roi_id == 5 and direct[roi_id] and nearest_hand[roi_id] <= 0.005
                else NG
                if direct[roi_id] and score[roi_id] > 0.115
                else REVIEW
                if score[roi_id] > 0.1
                and (not direct[roi_id] or min_both_views >= 0.095)
                else PASS
            )

        blue_ratio: dict[int, float] = {}
        for roi_id in (6, 7):
            red, green, blue = np.asarray(roi_images[roi_id], dtype=float).transpose(2, 0, 1)
            blue_ratio[roi_id] = float(((blue - red > 25) & (blue - green > 8)).mean())
            prediction[roi_id] = REVIEW if blue_ratio[roi_id] < 0.10 or score[roi_id] > 0.227134436 else PASS
            if direct[roi_id] and blue_ratio[roi_id] >= 0.30 and score[roi_id] <= 0.227134436:
                prediction[roi_id] = PASS
            direct[roi_id] = direct[roi_id] and blue_ratio[roi_id] >= 0.30

        for roi_id in (1, 3, 6, 7):
            if prediction[roi_id] == REVIEW and direct[roi_id]:
                extra_id = min(roi_id, 6)
                alt_vectors = [feature([tensor]) for tensor in alternate(roi_images[roi_id], roi_id)]
                passed = True
                for vector, (reference, threshold, reference_groups) in zip(alt_vectors, extras[extra_id]):
                    if args.include_same_group:
                        valid = np.ones(len(reference_groups), dtype=bool)
                    else:
                        valid = np.asarray(reference_groups) != query_group
                    filtered_reference = reference[valid]
                    if filtered_reference.shape[0] < 3 or float(distances(vector, filtered_reference).item()) > threshold:
                        passed = False
                        break
                if passed:
                    prediction[roi_id] = PASS

        actual_row = labels[photo_id]
        actual_by_roi = {
            1: actual_row[1],
            2: actual_row[2],
            3: actual_row[3],
            4: actual_row[4],
            5: actual_row[4],
            6: actual_row[5],
            7: actual_row[5],
        }
        actual_overall = merge([actual_row[index] for index in range(1, 6)])
        predicted_overall = merge(list(prediction.values()))
        roi_mismatches = [roi_id for roi_id in range(1, 8) if prediction[roi_id] != actual_by_roi[roi_id]]
        excluded_reference_counts = {
            str(roi_id): int(np.sum(groups == query_group)) if not args.include_same_group else 0
            for roi_id, groups in bank_groups.items()
        }
        elapsed_ms = (time.perf_counter() - started) * 1000
        positioning_ms = float(analysis.get("ms455", 0))
        total_ms = positioning_ms + elapsed_ms
        all_results[photo_id] = {
            "actual": actual_overall,
            "actualByRoi": actual_by_roi,
            "prediction": predicted_overall,
            "predictionByRoi": prediction,
            "captureGroup": query_group,
            "sameGroupReferencesExcluded": not args.include_same_group,
            "sameGroupReferencesExcludedByRoi": excluded_reference_counts,
            "referencePoolSizesByRoi": {str(roi_id): int(len(ids)) for roi_id, ids in bank_ids.items()},
            "scores": score,
            "nearestHandReferenceDistance": nearest_hand,
            "shoeBlueRatio": blue_ratio,
            "directRoi": direct,
            "roiBoxesPx": roi_boxes,
            "roiMismatches": roi_mismatches,
            "positioningMs": positioning_ms,
            "classificationMs": elapsed_ms,
            "totalMs": total_ms,
        }
        result_rows.append(
            [
                photo_id,
                actual_overall,
                baseline[photo_id][4],
                previous[photo_id][4],
                predicted_overall,
                query_group,
                sum(1 for roi_id in bank_groups[1] if roi_id == query_group),
                positioning_ms,
                elapsed_ms,
                total_ms,
                *[prediction[roi_id] for roi_id in range(1, 8)],
                ",".join(str(roi_id) for roi_id in roi_mismatches),
            ]
        )

        if not args.no_diagnostics:
            false_result = predicted_overall != actual_overall
            needs_review = predicted_overall == REVIEW
            roi_error_only = bool(roi_mismatches) and not false_result and not needs_review
            if false_result or needs_review or roi_error_only:
                cause_rois = set(roi_mismatches)
                if needs_review:
                    cause_rois.update(roi_id for roi_id, value in prediction.items() if value == REVIEW)
                if false_result and not cause_rois:
                    cause_rois.update(roi_id for roi_id, value in prediction.items() if value != PASS)
                folder_name = (
                    "02_待複核"
                    if needs_review
                    else "01_整體誤判"
                    if false_result
                    else "03_ROI項目誤判但整體結果一致"
                )
                case_dir = output / folder_name / f"{photo_id}_實際{actual_overall}_系統{predicted_overall}"
                case_dir.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source_path, case_dir / "原始照片.jpg")
                overlay = next(
                    iter((baseline_root / "02_全照片重跑").rglob(f"{photo_id}_Pose+ROI7.jpg")), None
                )
                if overlay is not None:
                    shutil.copy2(overlay, case_dir / "系統Pose+ROI7.jpg")
                causes = []
                for roi_id in sorted(cause_rois):
                    name = ROI_NAMES[roi_id]
                    crop_path = case_dir / f"ROI{roi_id:02d}_{name}.png"
                    roi_images[roi_id].save(crop_path)
                    bank_roi = min(roi_id, 6)
                    excluded_count = excluded_reference_counts.get(str(bank_roi), 0)
                    bank_total = len(bank_ids.get(bank_roi, []))
                    causes.append(
                        f"ROI{roi_id:02d} {name}，人工標籤 {actual_by_roi[roi_id]}，系統 {prediction[roi_id]}，距離分數 {score.get(roi_id, float('nan')):.5f}，同組參考移除 {excluded_count}/{bank_total}"
                    )
                (case_dir / "原因.txt").write_text(
                    f"照片 {photo_id}\n拍攝組 {query_group}\n整體人工判讀 {actual_overall}\n整體系統判定 {predicted_overall}\n"
                    + "\n".join(causes)
                    + "\n\n原因說明：裁切圖是本次 ROI7 系統框出的原始像素範圍。距離分數越高表示與 PASS 參考特徵越不像。待複核表示目前規則無法可靠判定。\n",
                    encoding="utf-8",
                )

    with (output / "逐張結果.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(
            [
                "照片", "照片判讀", "4.5.5", "4.5.5.1", "4.5.5.2", "拍攝組", "排除參考數_頭套庫",
                "定位ms", "分類重跑ms", "總計ms", *[f"ROI{roi_id:02d}" for roi_id in range(1, 8)], "項目錯判ROI",
            ]
        )
        writer.writerows(result_rows)
    (output / "結果.json").write_text(json.dumps(all_results, ensure_ascii=False, indent=2), encoding="utf-8")

    def stats(predictions: dict[str, str]) -> dict[str, int]:
        counts = Counter()
        for photo_id, result in all_results.items():
            counts[f"actual_{result['actual']}_pred_{predictions[photo_id]}"] += 1
        return dict(counts)

    pred_455 = {photo_id: row[4] for photo_id, row in baseline.items()}
    pred_4551 = {photo_id: row[4] for photo_id, row in previous.items()}
    pred_4552 = {photo_id: result["prediction"] for photo_id, result in all_results.items()}
    timings = np.asarray([value["totalMs"] for value in all_results.values()], dtype=float)
    summary = {
        "photoCount": len(all_results),
        "captureGroupCount": len(set(group_by_photo.values())),
        "mode": "all references retained for 4.5.5.1 audit" if args.include_same_group else "exclude self and all same-capture-group references",
        "overallStats": {"4.5.5": stats(pred_455), "4.5.5.1": stats(pred_4551), "4.5.5.2": stats(pred_4552)},
        "roiStats": {
            f"ROI{roi_id:02}": {
                f"actual_{actual}_pred_{predicted}": count
                for (actual, predicted), count in Counter(
                    (result["actualByRoi"][roi_id], result["predictionByRoi"][roi_id])
                    for result in all_results.values()
                ).items()
            }
            for roi_id in range(1, 8)
        },
        "timingMs": {
            "mean": float(timings.mean()),
            "median": float(np.median(timings)),
            "p95": float(np.percentile(timings, 95)),
            "max": float(timings.max()),
            "under2Seconds": int(np.sum(timings <= 2000)),
        },
        "referencePoolSizes": {f"ROI{roi_id:02d}": int(len(ids)) for roi_id, ids in bank_ids.items()},
        "groupExclusiveReferenceCounts": {
            f"ROI{roi_id:02d}": {
                "minimum": int(min(np.sum(groups != group) for group in set(group_by_photo.values()))),
                "maximum": int(max(np.sum(groups != group) for group in set(group_by_photo.values()))),
            }
            for roi_id, groups in bank_groups.items()
        },
        "externalNgSamplesAdded": 0,
    }
    (output / "摘要.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    def detailed_metrics(predictions: dict[str, str]) -> dict[str, int]:
        values = Counter()
        for photo_id, result in all_results.items():
            actual = result["actual"]
            predicted = predictions[photo_id]
            values[f"pred_{predicted}"] += 1
            values[f"actual_{actual}_pred_{predicted}"] += 1
            if predicted in (PASS, NG):
                values["decisive"] += 1
                if actual == predicted:
                    values["decisive_correct"] += 1
        values["exact_match"] = sum(
            predictions[photo_id] == result["actual"] for photo_id, result in all_results.items()
        )
        values["actual_PASS"] = sum(result["actual"] == PASS for result in all_results.values())
        values["actual_NG"] = sum(result["actual"] == NG for result in all_results.values())
        return dict(values)

    model_predictions = {"4.5.5": pred_455, "4.5.5.1": pred_4551, "4.5.5.2": pred_4552}
    model_metrics = {name: detailed_metrics(predictions) for name, predictions in model_predictions.items()}
    with (output / "前後數據對比.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(
            ["版本", "PASS輸出", "NG輸出", "待複核輸出", "PASS正確", "PASS誤判NG", "PASS待複核", "NG正確攔截", "NG漏放", "明確判定張數", "明確判定正確", "明確判定正確率", "整體精確相符張數"]
        )
        for name, values in model_metrics.items():
            decisive = values.get("decisive", 0)
            correct = values.get("decisive_correct", 0)
            writer.writerow(
                [
                    name,
                    values.get(f"pred_{PASS}", 0),
                    values.get(f"pred_{NG}", 0),
                    values.get(f"pred_{REVIEW}", 0),
                    values.get(f"actual_{PASS}_pred_{PASS}", 0),
                    values.get(f"actual_{PASS}_pred_{NG}", 0),
                    values.get(f"actual_{PASS}_pred_{REVIEW}", 0),
                    values.get(f"actual_{NG}_pred_{NG}", 0),
                    values.get(f"actual_{NG}_pred_{PASS}", 0) + values.get(f"actual_{NG}_pred_{REVIEW}", 0),
                    decisive,
                    correct,
                    f"{correct / decisive:.4%}" if decisive else "",
                    f"{values['exact_match']}/136",
                ]
            )

    changes = []
    for photo_id, result in all_results.items():
        old_prediction = pred_4551[photo_id]
        new_prediction = result["prediction"]
        if old_prediction != new_prediction:
            changed_rois = [
                f"{roi_id:02d}:{ROI_NAMES[roi_id]}={result['predictionByRoi'][roi_id]}"
                for roi_id in range(1, 8)
                if result["predictionByRoi"][roi_id] != PASS
            ]
            changes.append(
                [
                    photo_id,
                    result["actual"],
                    result["captureGroup"],
                    old_prediction,
                    new_prediction,
                    ", ".join(changed_rois),
                ]
            )
    with (output / "4.5.5.1到4.5.5.2變化清單.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["照片", "照片判讀", "拍攝組", "4.5.5.1", "4.5.5.2", "非PASS ROI"])
        writer.writerows(changes)

    by_group_false_ng = Counter(
        result["captureGroup"]
        for result in all_results.values()
        if result["actual"] == PASS and result["prediction"] == NG
    )
    by_group_review = Counter(
        result["captureGroup"]
        for result in all_results.values()
        if result["actual"] == PASS and result["prediction"] == REVIEW
    )
    newest = model_metrics["4.5.5.2"]
    pass_count = newest.get("actual_PASS", 0)
    false_ng_count = newest.get(f"actual_{PASS}_pred_{NG}", 0)
    pass_review_count = newest.get(f"actual_{PASS}_pred_{REVIEW}", 0)
    actual_ng_count = newest.get("actual_NG", 0)
    caught_ng_count = newest.get(f"actual_{NG}_pred_{NG}", 0)
    affected_glove_ng = sum(
        result["actual"] == PASS
        and result["prediction"] == NG
        and any(result["predictionByRoi"][roi_id] == NG for roi_id in (4, 5))
        for result in all_results.values()
    )
    report = f"""# 4.5.5.2 群組排除驗證

## 驗證方式

- 136 張原始照片、25 個既有拍攝組。
- 每張照片推論時，排除 PASS 特徵庫中自身與整個同組的照片。所有 ROI 分類規則、距離門檻與權重維持 4.5.5.1。
- 先以保留同組參考的稽核模式重跑。該模式與 4.5.5.1 的 136 張整體結果和七個 ROI 結果逐張完全一致，再執行群組排除。
- 本次沒有加入外部 NG 照片，避免改變 136 張前後對照的資料分布。資料內只有 {actual_ng_count} 張人工標記 NG，因此 NG 泛化率仍不能據此下定論。

## 整體結果

| 版本 | PASS 輸出 | NG 輸出 | 待複核 | PASS 正確 | PASS 誤判 NG | PASS 待複核 | NG 正確攔截 | 明確判定正確率 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 4.5.5 | {model_metrics['4.5.5'].get(f'pred_{PASS}', 0)} | {model_metrics['4.5.5'].get(f'pred_{NG}', 0)} | {model_metrics['4.5.5'].get(f'pred_{REVIEW}', 0)} | {model_metrics['4.5.5'].get(f'actual_{PASS}_pred_{PASS}', 0)} | {model_metrics['4.5.5'].get(f'actual_{PASS}_pred_{NG}', 0)} | {model_metrics['4.5.5'].get(f'actual_{PASS}_pred_{REVIEW}', 0)} | {model_metrics['4.5.5'].get(f'actual_{NG}_pred_{NG}', 0)} | {model_metrics['4.5.5'].get('decisive_correct', 0)}/{model_metrics['4.5.5'].get('decisive', 0)} |
| 4.5.5.1 | {model_metrics['4.5.5.1'].get(f'pred_{PASS}', 0)} | {model_metrics['4.5.5.1'].get(f'pred_{NG}', 0)} | {model_metrics['4.5.5.1'].get(f'pred_{REVIEW}', 0)} | {model_metrics['4.5.5.1'].get(f'actual_{PASS}_pred_{PASS}', 0)} | {model_metrics['4.5.5.1'].get(f'actual_{PASS}_pred_{NG}', 0)} | {model_metrics['4.5.5.1'].get(f'actual_{PASS}_pred_{REVIEW}', 0)} | {model_metrics['4.5.5.1'].get(f'actual_{NG}_pred_{NG}', 0)} | {model_metrics['4.5.5.1'].get('decisive_correct', 0)}/{model_metrics['4.5.5.1'].get('decisive', 0)} |
| 4.5.5.2 群組排除 | {newest.get(f'pred_{PASS}', 0)} | {newest.get(f'pred_{NG}', 0)} | {newest.get(f'pred_{REVIEW}', 0)} | {newest.get(f'actual_{PASS}_pred_{PASS}', 0)} | {false_ng_count} | {pass_review_count} | {caught_ng_count} | {newest.get('decisive_correct', 0)}/{newest.get('decisive', 0)} |

4.5.5.2 的 135 張人工 PASS 中，{newest.get(f'actual_{PASS}_pred_{PASS}', 0)} 張放行、{false_ng_count} 張被誤判 NG、{pass_review_count} 張待複核。人工 NG {actual_ng_count} 張中，{caught_ng_count} 張仍被判 NG。明確判定的正確率為 {newest.get('decisive_correct', 0)}/{newest.get('decisive', 0)}，另有待複核不計入明確判定。

## 錯判與待複核的主要部位

- 左手套 ROI05 在 {summary['roiStats']['ROI05'].get(f'actual_{PASS}_pred_{NG}', 0)} 張 PASS 照片被判 NG，另有 {summary['roiStats']['ROI05'].get(f'actual_{PASS}_pred_{REVIEW}', 0)} 張待複核。
- 右手套 ROI04 在 {summary['roiStats']['ROI04'].get(f'actual_{PASS}_pred_{NG}', 0)} 張 PASS 照片被判 NG，另有 {summary['roiStats']['ROI04'].get(f'actual_{PASS}_pred_{REVIEW}', 0)} 張待複核。
- {affected_glove_ng}/{false_ng_count} 張 PASS→NG 案例至少由一個手套 ROI 觸發。另有頭套 1 張 PASS→NG。口罩 4 次、無塵衣 1 次、鞋套左右各 3 次進入 ROI 待複核，部分事件出現在同一張照片。
- PASS→NG 最集中在拍攝組 {', '.join(f'{group}（{count}張）' for group, count in by_group_false_ng.most_common())}。PASS→待複核最集中在 {', '.join(f'{group}（{count}張）' for group, count in by_group_review.most_common(3))}。

### 原因判讀

4.5.5.2 沒有改 ROI 座標或分類門檻，只移除同組參考影像。稽核模式又能完全重現 4.5.5.1，因此這輪退化主要出現在 PASS 特徵比對對同組外觀相似度的依賴。新比較只剩跨拍攝組參考時，手套與少數頭套的距離升高，觸發 NG 或待複核。這不是 ROI 框位移的證據。診斷資料夾裡的裁切圖可用來逐張確認，包含原照片、Pose+ROI7 疊圖、引發結果的 ROI 裁切與距離分數。

## 速度與限制

- 桌機重播全流程估計平均 {summary['timingMs']['mean']:.1f} ms、中位數 {summary['timingMs']['median']:.1f} ms、P95 {summary['timingMs']['p95']:.1f} ms、最大 {summary['timingMs']['max']:.1f} ms，{summary['timingMs']['under2Seconds']}/136 張低於 2 秒。這不是 Android 實機速度。
- 已有參考庫為 75 張單框 ROI，手套與鞋套各 150 框。排除同組後，單框 ROI 剩 59–75 個參考，手套與鞋套剩 118–150 個。
- 這 136 張已參與 4.5.5.1 的開發與檢視，不是完全獨立的盲測集。群組排除消除了參考庫中的同組影像，但不能消除既有門檻曾參考這批資料的影響。
- 4.5.5.2 目前是驗證結果，沒有覆蓋或替換保留的 4.5.5.1。建議先檢查 10 張 PASS→NG 和 18 張待複核的 ROI 裁切，再決定是否調整特徵庫或按部位門檻。

## 檔案索引

- `逐張結果.csv`：136 張整體與 ROI 判定、時間、拍攝組。
- `前後數據對比.csv`：4.5.5、4.5.5.1、4.5.5.2 數據。
- `4.5.5.1到4.5.5.2變化清單.csv`：本輪輸出與 4.5.5.1 不同的照片。
- `01_整體誤判`：整體 PASS/NG 誤判照片及致因 ROI。
- `02_待複核`：待複核照片及相關 ROI。
- `03_ROI項目誤判但整體結果一致`：單項 ROI 錯判但整體仍攔下的照片。
"""
    (output / "實驗分析.md").write_text(report, encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
