"""Train only the seven-class ROI locator from the human-reviewed boxes.

No PASS/NG photo classifier is trained by this script.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import shutil
from collections import Counter, defaultdict
from pathlib import Path

from PIL import Image, ImageOps

DESKTOP = Path.home() / "Desktop"
REVIEW_DIR = DESKTOP / "無塵室_ROI第三步審查"
REVIEW_JSON = REVIEW_DIR / "review.json"
REVIEW_DATA = REVIEW_DIR / "data.json"
LABEL_CSV = DESKTOP / "無塵一新版本" / "原始PPT-20區裁切覆核" / "原始判讀.csv"
DEFAULT_OUTPUT = DESKTOP / "cleanroom-training" / "roi7-manual-v1"
START_WEIGHTS = Path(__file__).resolve().parents[2] / "yolo11n.pt"

# Box ordering in review.json: cap, mask, coverall, person-right hand,
# person-left hand, person-right shoe, person-left shoe.
ROI_CLASSES = [
    (0, "cap"),
    (1, "mask"),
    (2, "coverall"),
    (3, "hand_right"),
    (4, "hand_left"),
    (5, "shoe_right"),
    (6, "shoe_left"),
]
SPLITS = {"train": "train", "validation": "val", "test": "test"}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_inputs():
    review = json.loads(REVIEW_JSON.read_text(encoding="utf-8"))
    source_dir = Path(json.loads(REVIEW_DATA.read_text(encoding="utf-8"))["source"])
    with LABEL_CSV.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    items_by_photo = defaultdict(set)
    photo_split = {}
    photo_group = {}
    for row in rows:
        name = row["照片"]
        items_by_photo[name].add(row["項目"])
        split, group = row["分組"], row["拍攝群組"]
        if name in photo_split and photo_split[name] != split:
            raise ValueError(f"Inconsistent split for {name}")
        if name in photo_group and photo_group[name] != group:
            raise ValueError(f"Inconsistent capture group for {name}")
        photo_split[name], photo_group[name] = split, group
    expected_items = {"頭套", "口罩", "無塵衣", "手套", "鞋套"}
    if len(review) != 136 or set(review) != set(items_by_photo):
        raise ValueError("The manual ROI review and 136-photo judgment set do not match")
    for name in review:
        if items_by_photo[name] != expected_items:
            raise ValueError(f"Expected all five item labels for {name}")
        if photo_split[name] not in SPLITS:
            raise ValueError(f"Unknown split {photo_split[name]} for {name}")
        if not (source_dir / name).is_file():
            raise FileNotFoundError(source_dir / name)
    return review, source_dir, photo_split, photo_group


def prepare(output: Path, review, source_dir: Path, photo_split, photo_group):
    dataset = output / "roi-detection"
    if dataset.exists():
        raise FileExistsError(f"Refusing to overwrite an existing dataset: {dataset}")
    dataset.mkdir(parents=True)
    audit = []
    counts = Counter()
    total_boxes = 0
    for name in sorted(review):
        split = SPLITS[photo_split[name]]
        source = source_dir / name
        with Image.open(source) as opened:
            image = ImageOps.exif_transpose(opened).convert("RGB")
        width, height = image.size
        image_out = dataset / "images" / split / name
        image_out.parent.mkdir(parents=True, exist_ok=True)
        # Save EXIF-corrected pixels so the image coordinates match the review UI.
        image.save(image_out, format="JPEG", quality=95, optimize=True)
        raw_boxes = review[name].get("boxes") or []
        lines = []
        missing = []
        for roi_index, class_name in ROI_CLASSES:
            box = raw_boxes[roi_index] if roi_index < len(raw_boxes) else None
            if not isinstance(box, (list, tuple)) or len(box) != 4:
                missing.append(f"{roi_index + 1:02d}:{class_name}")
                continue
            left, top, right, bottom = [int(value) for value in box]
            if left < 0 or top < 0 or right > width or bottom > height or right <= left or bottom <= top:
                raise ValueError(f"Invalid ROI {roi_index + 1} in {name}: {box}, image={width}x{height}")
            cx, cy = (left + right) / (2 * width), (top + bottom) / (2 * height)
            bw, bh = (right - left) / width, (bottom - top) / height
            lines.append(f"{roi_index} {cx:.8f} {cy:.8f} {bw:.8f} {bh:.8f}")
            counts[class_name] += 1
            total_boxes += 1
        label_out = dataset / "labels" / split / f"{Path(name).stem}.txt"
        label_out.parent.mkdir(parents=True, exist_ok=True)
        label_out.write_text("\n".join(lines) + "\n", encoding="utf-8")
        audit.append({"photo": name, "group": photo_group[name], "split": photo_split[name],
                      "roiCount": len(lines), "missingRoi": ";".join(missing)})

    names = [name for _, name in ROI_CLASSES]
    yaml_path = dataset / "dataset.yaml"
    yaml_path.write_text(
        f'path: "{dataset.resolve().as_posix()}"\n'
        "train: images/train\nval: images/val\ntest: images/test\n"
        "names:\n" + "".join(f"  {i}: {name}\n" for i, name in enumerate(names)),
        encoding="utf-8",
    )
    with (output / "roi7-annotation-audit.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["photo", "group", "split", "roiCount", "missingRoi"])
        writer.writeheader()
        writer.writerows(audit)
    meta = {
        "datasetVersion": "roi7-manual-v1",
        "scope": "ROI localization only. No photo PASS/NG classifier training.",
        "photoCount": len(review),
        "validBoxCount": total_boxes,
        "roiCountsByClass": dict(counts),
        "classOrder": names,
        "sourceHashes": {"reviewJson": sha256(REVIEW_JSON), "judgmentCsv": sha256(LABEL_CSV)},
        "splitPhotoCounts": dict(Counter(photo_split.values())),
        "missingBoxes": [row for row in audit if row["missingRoi"]],
        "poseUsage": "not used to generate or replace these manual ROI boxes",
    }
    (output / "dataset-metadata.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"dataset": str(dataset), "photos": len(review), "validBoxes": total_boxes,
                      "classCounts": dict(counts), "missing": meta["missingBoxes"]}, ensure_ascii=False, indent=2), flush=True)
    return yaml_path


def train_locator(dataset_yaml: Path, output: Path, epochs: int, batch: int, device: str):
    from ultralytics import YOLO
    if not START_WEIGHTS.is_file():
        raise FileNotFoundError(f"YOLO11n starting weights missing: {START_WEIGHTS}")
    model = YOLO(str(START_WEIGHTS))
    model.train(
        data=str(dataset_yaml), imgsz=640, epochs=epochs, batch=batch, device=device,
        workers=4, project=str(output / "runs"), name="roi7-yolo11n-v1", exist_ok=True,
        seed=20261221, patience=25, close_mosaic=10, mosaic=0.25,
        fliplr=0.0, flipud=0.0, degrees=2.0, translate=0.03, scale=0.12,
        hsv_h=0.01, hsv_s=0.12, hsv_v=0.12, amp=True, plots=True, verbose=True,
    )
    run_dir = Path(model.trainer.save_dir)
    best_path = run_dir / "weights" / "best.pt"
    if not best_path.is_file():
        raise FileNotFoundError(f"Training did not produce {best_path}")
    best = YOLO(str(best_path))
    metrics = best.val(data=str(dataset_yaml), split="test", imgsz=640, batch=batch, device=device, plots=True)
    onnx_path = best.export(format="onnx", imgsz=640, dynamic=False, simplify=True, opset=12,
                            half=False, device=device)
    report = {
        "modelVersion": "roi7-yolo11n-v1",
        "scope": "ROI localization only. No photo PASS/NG classifier training.",
        "bestWeights": str(best_path),
        "onnx": str(onnx_path),
        "testMetrics": {
            "map50": float(metrics.box.map50), "map50_95": float(metrics.box.map),
            "precision": float(metrics.box.mp), "recall": float(metrics.box.mr),
            "perClassMap50": [float(value) for value in metrics.box.ap50],
            "perClassMap50_95": [float(value) for value in metrics.box.maps],
        },
    }
    (output / "roi7-locator-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--prepare-only", action="store_true")
    parser.add_argument("--train-detector", action="store_true")
    parser.add_argument("--epochs", type=int, default=100)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--device", default="0")
    args = parser.parse_args()
    if not args.prepare_only and not args.train_detector:
        parser.error("Choose --prepare-only or --train-detector")
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    review, source_dir, photo_split, photo_group = load_inputs()
    dataset_yaml = output / "roi-detection" / "dataset.yaml"
    if not dataset_yaml.is_file():
        dataset_yaml = prepare(output, review, source_dir, photo_split, photo_group)
    else:
        metadata = json.loads((output / "dataset-metadata.json").read_text(encoding="utf-8"))
        hashes = {"reviewJson": sha256(REVIEW_JSON), "judgmentCsv": sha256(LABEL_CSV)}
        previous_hashes = metadata.get("sourceHashes")
        if previous_hashes is None and metadata.get("sourceFiles"):
            old = metadata["sourceFiles"]
            previous_hashes = {"reviewJson": old.get("reviewJsonSha256"), "judgmentCsv": old.get("photoJudgmentsSha256")}
        if previous_hashes != hashes:
            raise ValueError("Prepared ROI dataset does not match current annotations and labels")
        metadata["scope"] = "ROI localization only. No photo PASS/NG classifier training."
        metadata["poseUsage"] = "not used to generate or replace these manual ROI boxes"
        metadata.pop("trainingSemantics", None)
        metadata["sourceHashes"] = hashes
        metadata.pop("sourceFiles", None)
        (output / "dataset-metadata.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
    if args.train_detector:
        train_locator(dataset_yaml, output, args.epochs, args.batch, args.device)


if __name__ == "__main__":
    main()
