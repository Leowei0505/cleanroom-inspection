#!/usr/bin/env python3
"""Train and evaluate the experimental frozen-MobileNet footwear head."""

from __future__ import annotations

import hashlib
import argparse
import json
import math
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from scipy.optimize import minimize


ROOT = Path(__file__).resolve().parents[2]
ARCHIVE_ROOT = Path(os.environ.get("CLEANROOM_ARCHIVE_DIR", Path.home() / "Desktop/cleanroom-archive/phase5-evidence")).expanduser().resolve()
MODEL_PATH = ROOT / "public/models/mobilenetv3-small-imagenet1k-v1-features.onnx"
SOURCES_PATH = ROOT / "scripts/foot-classifier/sources.json"
OUTPUT_MODEL_PATH = ROOT / "public/models/footwear-linear-classifier-v1.json"
OUTPUT_REPORT_PATH = ARCHIVE_ROOT / "evaluation-data/foot-classifier/phase5-9-analysis.json"
OUTPUT_DATASET_PATH = ARCHIVE_ROOT / "evaluation-data/foot-classifier/dataset-manifest.json"
OUTPUT_SUMMARY_PATH = ARCHIVE_ROOT / "evaluation-data/foot-classifier/phase5-9-summary.md"
INPUT_SIZE = 224
ROI_SIZE = 128
MEANS = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STDS = np.array([0.229, 0.224, 0.225], dtype=np.float32)
L2_GRID = [1.0, 0.3, 0.1, 0.03, 0.01, 0.003, 0.001, 0.0003]
PASS_THRESHOLD = 0.65
NG_THRESHOLD = 0.35


def resolve_source_path(relative_path: str) -> Path:
    project_path = ROOT / relative_path
    if project_path.is_file():
        return project_path
    index_path = ARCHIVE_ROOT / "file-index.json"
    if index_path.is_file():
        entries = json.loads(index_path.read_text(encoding="utf-8-sig"))["entries"]
        by_path = {entry["originalPath"].replace("\\", "/"): entry for entry in entries}
        entry = by_path.get(relative_path.replace("\\", "/"))
        if entry:
            if entry.get("archivePath"):
                return ARCHIVE_ROOT / entry["archivePath"]
            target = entry.get("duplicateOf", "")
            if target.startswith("archive:"):
                return ARCHIVE_ROOT / target[len("archive:"):]
            if target.startswith("retained-project:"):
                return ROOT / target[len("retained-project:"):]
    raise FileNotFoundError(f"Source not found in project or archived index: {relative_path}")


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def validate_source_splits(sources):
    groups = {}
    for source in sources:
        if source.get("label") not in ("PASS", "NG") or not source.get("labelEvidence"):
            raise ValueError(f"Every source needs a manually confirmed PASS/NG label and evidence: {source.get('sourceId')}")
        if source.get("split") not in ("train", "independent_test"):
            raise ValueError(f"Unsupported data split for {source.get('sourceId')}: {source.get('split')}")
        previous = groups.setdefault(source["sourceGroup"], source["split"])
        if previous != source["split"]:
            raise ValueError(f"Source group crosses train/test split: {source['sourceGroup']}")


def extract_features(session, image_path: Path, crop: dict):
    image = ImageOps.exif_transpose(Image.open(image_path)).convert("RGB")
    left, top = crop["x"], crop["y"]
    right, bottom = left + crop["width"], top + crop["height"]
    roi = image.crop((left, top, right, bottom))
    if roi.width != crop["width"] or roi.height != crop["height"]:
        raise ValueError(f"ROI bounds outside image: {image_path} {crop}")

    # Match the app: crop the native pixels, fit within a gray 128px square,
    # resize to 224px, then apply ImageNet normalization.
    scale = min(ROI_SIZE / roi.width, ROI_SIZE / roi.height)
    resized_size = (max(1, round(roi.width * scale)), max(1, round(roi.height * scale)))
    resized = roi.resize(resized_size, Image.Resampling.BILINEAR)
    canvas = Image.new("RGB", (ROI_SIZE, ROI_SIZE), (127, 127, 127))
    canvas.paste(resized, ((ROI_SIZE - resized.width) // 2, (ROI_SIZE - resized.height) // 2))
    input_image = canvas.resize((INPUT_SIZE, INPUT_SIZE), Image.Resampling.BILINEAR)
    pixels = np.asarray(input_image, dtype=np.float32) / 255.0
    tensor = ((pixels - MEANS) / STDS).transpose(2, 0, 1)[None, ...].astype(np.float32)

    started = time.perf_counter()
    output = session.run(["features"], {session.get_inputs()[0].name: tensor})[0][0]
    inference_ms = (time.perf_counter() - started) * 1000
    norm = float(np.linalg.norm(output))
    if not math.isfinite(norm) or norm <= 1e-12 or output.shape != (576,):
        raise ValueError(f"Invalid MobileNet embedding for {image_path}: {output.shape}")
    return output / norm, inference_ms, image.size


def sigmoid(value):
    value = np.clip(value, -40.0, 40.0)
    return 1.0 / (1.0 + np.exp(-value))


def fit_logistic(x, y, sample_weights, regularization):
    dimension = x.shape[1]

    def objective(params):
        weights, bias = params[:dimension], params[dimension]
        logits = x @ weights + bias
        losses = np.logaddexp(0.0, logits) - y * logits
        loss = float(np.sum(sample_weights * losses) + regularization * np.dot(weights, weights) / 2)
        residual = sample_weights * (sigmoid(logits) - y)
        grad_w = x.T @ residual + regularization * weights
        grad_b = float(np.sum(residual))
        return loss, np.concatenate((grad_w, [grad_b]))

    result = minimize(
        objective,
        np.zeros(dimension + 1, dtype=np.float64),
        jac=True,
        method="L-BFGS-B",
        options={"maxiter": 1000, "ftol": 1e-12, "gtol": 1e-9},
    )
    if not result.success and not np.all(np.isfinite(result.x)):
        raise RuntimeError(f"Logistic regression did not converge: {result.message}")
    return result.x[:dimension], float(result.x[dimension]), {
        "optimizer": "scipy.optimize L-BFGS-B",
        "converged": bool(result.success),
        "message": str(result.message),
        "iterations": int(result.nit),
        "regularizationLambda": regularization,
        "groupBalancedAndClassBalancedWeights": True,
    }


def assign_group_balanced_weights(records):
    by_class = {}
    for row in records:
        by_class.setdefault(row["label"], {}).setdefault(row["sourceGroup"], 0)
        by_class[row["label"]][row["sourceGroup"]] += 1
    if set(by_class) != {"PASS", "NG"}:
        raise ValueError("Training requires at least one manually labeled PASS and NG source group.")
    weights = []
    for row in records:
        group_count = len(by_class[row["label"]])
        samples_in_group = by_class[row["label"]][row["sourceGroup"]]
        weights.append(0.5 / group_count / samples_in_group)
    return np.asarray(weights, dtype=np.float64)


def prediction_status(probability):
    if probability >= PASS_THRESHOLD:
        return "PASS"
    if probability <= NG_THRESHOLD:
        return "NG"
    return "UNKNOWN"


def confusion(records):
    matrix = {truth: {pred: 0 for pred in ("PASS", "NG", "UNKNOWN")} for truth in ("PASS", "NG")}
    for row in records:
        matrix[row["label"]][row["predictedStatus"]] += 1
    return matrix


def summarize_baseline(sample_id, region_id, roi_record, thresholds):
    original = roi_record.get("original", {})
    existing = original.get("cosineExistingManifest") or {}
    patch = original.get("patchSpatialTop5")
    score = existing.get("score")
    threshold = thresholds[region_id]
    if score is None:
        cosine_status = "UNKNOWN"
    elif region_id == "rightFoot" and threshold["rejectBelow"] <= score < threshold["passThreshold"]:
        cosine_status = "UNKNOWN"
    else:
        cosine_status = "PASS" if score >= threshold["passThreshold"] else "NG"
    return {
        "cosine": score,
        "cosineStatus": cosine_status,
        "cosineBestReference": existing.get("bestReference"),
        "cosineReferenceCount": existing.get("referenceCount"),
        "cosineThreshold": threshold["passThreshold"],
        "cosineRejectBelow": threshold["rejectBelow"],
        "patchSpatialTop5Anomaly": patch,
        "patchStatus": "not_calibrated_diagnostic_only",
        "cosinePlusPatch": original.get("combinationCosinePlusPatch"),
    }


def summarize_vendor_loo(source_id, region_id, loo_samples, thresholds):
    source = loo_samples.get(region_id, {}).get(source_id)
    if not source:
        return None
    score = source.get("cosineMax")
    threshold = thresholds[region_id]
    cosine_status = "UNKNOWN" if score is None else (
        "UNKNOWN" if region_id == "rightFoot" and threshold["rejectBelow"] <= score < threshold["passThreshold"]
        else "PASS" if score >= threshold["passThreshold"] else "NG"
    )
    return {
        "cosine": score,
        "cosineStatus": cosine_status,
        "cosineBestReference": None,
        "cosineReferenceCount": None,
        "cosineThreshold": threshold["passThreshold"],
        "cosineRejectBelow": threshold["rejectBelow"],
        "patchSpatialTop5Anomaly": source.get("patchSpatialTop5"),
        "patchStatus": "not_calibrated_diagnostic_only",
        "cosinePlusPatch": None,
        "cosineSource": "vendor_pass_leave_one_source_out",
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--version", choices=("v1", "v2"), default="v1")
    parser.add_argument("--sources", type=Path)
    args = parser.parse_args()
    model_version = f"footwear-logistic-head-{args.version}"
    sources_path = args.sources or (SOURCES_PATH if args.version == "v1" else ROOT / "scripts/foot-classifier/sources-v2.json")
    output_model_path = OUTPUT_MODEL_PATH if args.version == "v1" else ROOT / "public/models/footwear-linear-classifier-v2.json"
    output_report_path = OUTPUT_REPORT_PATH if args.version == "v1" else ARCHIVE_ROOT / "evaluation-data/foot-classifier/phase5-11-analysis.json"
    output_dataset_path = OUTPUT_DATASET_PATH if args.version == "v1" else ARCHIVE_ROOT / "evaluation-data/foot-classifier/phase5-11-dataset-manifest.json"
    output_summary_path = OUTPUT_SUMMARY_PATH if args.version == "v1" else ARCHIVE_ROOT / "evaluation-data/foot-classifier/phase5-11-summary.md"
    sources_config = load_json(sources_path)
    if not sources_config.get("sources"):
        raise ValueError(f"No manually labeled sources are available in {sources_path}.")
    validate_source_splits(sources_config["sources"])
    if args.version == "v2":
        training_groups = {
            label: {row["sourceGroup"] for row in sources_config["sources"] if row["split"] == "train" and row["label"] == label}
            for label in ("PASS", "NG")
        }
        if any(len(groups) < 2 for groups in training_groups.values()):
            raise ValueError("v2 needs at least two independent training source groups for both PASS and NG.")
    analysis_path = resolve_source_path(sources_config["analysisSource"])
    analysis = load_json(analysis_path)
    analysis_samples = {item["id"]: item for item in analysis["testSamples"]}
    video_references = {}
    for item in analysis.get("referenceSources", []):
        if item.get("mode") == "original" and item.get("label") == "PASS":
            video_references.setdefault(item["id"], {})[item["roiType"]] = item["crop"]
    vendor_loo_samples = {
        region_id: {row["source"]: row for row in value.get("samples", [])}
        for region_id, value in analysis.get("vendorPassLeaveOneSourceOut", {}).get("original", {}).items()
    }

    thresholds = {
        "leftFoot": {"passThreshold": 0.70, "rejectBelow": None},
        "rightFoot": {"passThreshold": 0.75, "rejectBelow": 0.62},
    }
    session = ort.InferenceSession(str(MODEL_PATH), providers=["CPUExecutionProvider"])
    records = []
    source_rows = []
    for source in sources_config["sources"]:
        image_path = resolve_source_path(source["imagePath"])
        if not image_path.is_file():
            raise FileNotFoundError(f"Missing labeled source image: {image_path}")
        sample = analysis_samples.get(source["sampleId"])
        crop_map = source.get("roiPixelBounds")
        crop_map = crop_map or (video_references.get(source["sampleId"], {}) if source["sampleId"].startswith("vendor360_") else None)
        if not crop_map and sample:
            crop_map = {
                "leftFoot": sample["sides"]["leftFoot"]["original"]["crop"],
                "rightFoot": sample["sides"]["rightFoot"]["original"]["crop"],
            }
        if set(crop_map) != {"leftFoot", "rightFoot"}:
            raise ValueError(f"Missing independent left/right ROI for {source['sourceId']}")

        feature_time_ms = {}
        for region_id in ("leftFoot", "rightFoot"):
            embedding, infer_ms, image_size = extract_features(session, image_path, crop_map[region_id])
            crop = crop_map[region_id]
            record = {
                "sourceId": source["sourceId"],
                "sourceGroup": source["sourceGroup"],
                "label": source["label"],
                "side": region_id,
                "imagePath": source["imagePath"],
                "labelEvidence": source["labelEvidence"],
                "split": source["split"],
                "referenceBankUsed": source.get("referenceBankUsed", False),
                "evidenceType": source.get("evidenceType", "training_backtest" if source["split"] == "train" else "held_out_source_group_test"),
                "imageWidth": image_size[0],
                "imageHeight": image_size[1],
                "roiPixelBounds": crop,
                "roiWidthPx": crop["width"],
                "roiHeightPx": crop["height"],
                "embedding": embedding,
                "featureExtractionMs": round(infer_ms, 3),
                "baseline": summarize_baseline(source["sampleId"], region_id, sample["sides"][region_id], thresholds)
                    if sample else summarize_vendor_loo(source["sampleId"], region_id, vendor_loo_samples, thresholds),
            }
            records.append(record)
            feature_time_ms[region_id] = round(infer_ms, 3)
        source_rows.append({
            **{k: v for k, v in source.items()},
            "resolvedImagePath": ("archive:" + str(image_path.relative_to(ARCHIVE_ROOT)).replace("\\", "/")) if image_path.is_relative_to(ARCHIVE_ROOT) else str(image_path.relative_to(ROOT)).replace("\\", "/"),
            "imageSha256": hashlib.sha256(image_path.read_bytes()).hexdigest(),
            "roiFeaturesMs": feature_time_ms,
        })

    train_records = [item for item in records if item["split"] == "train"]
    independent_test_records = [item for item in records if item["split"] == "independent_test"]

    # Select regularization only from source-group holdouts inside the training set.
    # The independent pass_001 group is never used to tune model parameters.
    group_validation = []
    train_groups = sorted({row["sourceGroup"] for row in train_records})
    pass_groups = [group for group in train_groups if any(row["sourceGroup"] == group and row["label"] == "PASS" for row in train_records)]
    for l2 in L2_GRID:
        folds = []
        for held_group in pass_groups:
            fold_train = [row for row in train_records if row["sourceGroup"] != held_group]
            fold_test = [row for row in train_records if row["sourceGroup"] == held_group]
            if {row["label"] for row in fold_train} != {"PASS", "NG"} or not fold_test:
                continue
            fold_x = np.stack([row["embedding"] for row in fold_train]).astype(np.float64)
            fold_y = np.array([1.0 if row["label"] == "PASS" else 0.0 for row in fold_train], dtype=np.float64)
            fold_weights = assign_group_balanced_weights(fold_train)
            fold_model_weights, fold_bias, _ = fit_logistic(fold_x, fold_y, fold_weights, l2)
            fold_predictions = []
            for row in fold_test:
                probability = float(sigmoid(np.dot(fold_model_weights, row["embedding"]) + fold_bias))
                fold_predictions.append({
                    "sourceId": row["sourceId"],
                    "side": row["side"],
                    "label": row["label"],
                    "passProbability": round(probability, 8),
                    "predictedStatus": prediction_status(probability),
                })
            folds.append({
                "heldOutSourceGroup": held_group,
                "label": "PASS",
                "sampleCount": len(fold_test),
                "passAcceptedCount": sum(row["predictedStatus"] == "PASS" for row in fold_predictions),
                "passUnknownCount": sum(row["predictedStatus"] == "UNKNOWN" for row in fold_predictions),
                "results": fold_predictions,
            })
        group_acceptance = [fold["passAcceptedCount"] / fold["sampleCount"] for fold in folds]
        group_score = float(np.mean(group_acceptance)) if group_acceptance else -1.0
        group_validation.append({"l2Lambda": l2, "meanSourceGroupPassAcceptance": group_score, "folds": folds})

    eligible = [row for row in group_validation if row["meanSourceGroupPassAcceptance"] >= 0]
    if not eligible:
        raise ValueError("Cannot choose L2 regularization: no training-set PASS source group can be held out while retaining both classes.")
    # Prefer the strongest regularization among settings with the best group-level PASS acceptance.
    best_score = max(row["meanSourceGroupPassAcceptance"] for row in eligible)
    selected_l2 = max(row["l2Lambda"] for row in eligible if row["meanSourceGroupPassAcceptance"] == best_score)

    x_train = np.stack([item["embedding"] for item in train_records]).astype(np.float64)
    y_train = np.array([1.0 if item["label"] == "PASS" else 0.0 for item in train_records], dtype=np.float64)
    weights = assign_group_balanced_weights(train_records)
    train_start = time.perf_counter()
    model_weights, bias, train_config = fit_logistic(x_train, y_train, weights, selected_l2)
    training_ms = round((time.perf_counter() - train_start) * 1000, 3)

    for row in records:
        classifier_started = time.perf_counter()
        probability = float(sigmoid(np.dot(model_weights, row["embedding"]) + bias))
        classifier_head_ms = round((time.perf_counter() - classifier_started) * 1000, 5)
        row["passProbability"] = round(probability, 8)
        row["classifierHeadInferenceMs"] = classifier_head_ms
        row["predictedStatus"] = prediction_status(probability)
        row["correct"] = row["predictedStatus"] == row["label"]
        row.pop("embedding")

    train_set_predictions = [item for item in records if item["split"] == "train"]
    independent_results = [item for item in records if item["split"] == "independent_test"]
    pass001_split_results = [item for item in independent_results if item["sourceGroup"] == "pass-001-photo"]

    for item in records:
        item["methodComparison"] = {
            "cosine": item["baseline"]["cosine"] if item["baseline"] else None,
            "cosineStatus": item["baseline"]["cosineStatus"] if item["baseline"] else None,
            "patchSpatialTop5Anomaly": item["baseline"]["patchSpatialTop5Anomaly"] if item["baseline"] else None,
            "patchStatus": "diagnostic_only_no_calibrated_decision" if item["baseline"] else None,
            "classifierPassProbability": item["passProbability"],
            "classifierStatus": item["predictedStatus"],
            "splitEvidence": item["evidenceType"],
        }

    independent_ng_groups = sorted({r["sourceGroup"] for r in independent_results if r["label"] == "NG"})
    report = {
        "schemaVersion": 1,
        "phase": f"Phase 5-{9 if args.version == 'v1' else 11} footwear frozen-backbone logistic regression PoC",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "status": "experimental_uncalibrated",
        "model": {
            "artifact": output_model_path.relative_to(ROOT).as_posix(),
            "architecture": "576-D L2-regularized logistic regression head over frozen MobileNetV3-Small ImageNet embedding",
            "modelVersion": model_version,
            "backboneVersion": "torchvision-mobilenet_v3_small-imagenet1k_v1-features-onnx-v1",
            "preprocessingVersion": "rgb-letterbox-224-imagenet-normalize-v1 (Pillow bilinear approximates browser canvas bilinear)",
            "trainingParameters": train_config,
            "l2Selection": {
                "selectionMethod": "leave-one-PASS-source-group-out within training groups; maximize source-group PASS acceptance and break ties toward stronger L2 regularization",
                "independentTestUsedForSelection": False,
                "candidates": group_validation,
                "selectedLambda": selected_l2,
            "limitation": "Regularization selection holds out PASS source groups only; NG groups are not used for model selection and their error rate is not estimated by this step.",
            },
            "trainingMs": training_ms,
            "decisionPolicy": {
                "passAtOrAbove": PASS_THRESHOLD,
                "ngAtOrBelow": NG_THRESHOLD,
                "between": "UNKNOWN",
                "calibrationStatus": "uncalibrated_experimental_confidence_band",
                "note": "Probability cutoffs are a conservative PoC confidence band, not a calibrated production threshold.",
            },
        },
        "dataset": {
            "sourceCount": len(source_rows),
            "sourceGroupCount": len({row["sourceGroup"] for row in source_rows}),
            "roiCount": len(records),
            "leftFootRoiCount": sum(row["side"] == "leftFoot" for row in records),
            "rightFootRoiCount": sum(row["side"] == "rightFoot" for row in records),
            "trainingPassRois": sum(r["label"] == "PASS" for r in train_records),
            "trainingNgRois": sum(r["label"] == "NG" for r in train_records),
            "independentTestPassRois": sum(r["label"] == "PASS" for r in independent_results),
            "independentTestNgRois": sum(r["label"] == "NG" for r in independent_results),
            "independentPassSourceGroups": sorted({r["sourceGroup"] for r in independent_results if r["label"] == "PASS"}),
            "independentNgSourceGroups": independent_ng_groups,
            "splitPolicy": "Source groups are kept within one split. Frames from the same vendor 360 video share one group. Existing vendor feature references remain training only. Phase 5-10 ordinary-shoe examples are used as v2 training after earlier v1 error analysis; Phase 5-11 user photos and pass_001 are held out from v2 training. Held-out cases are regression evidence, not blind tests, because they were already inspected during development.",
            "sources": source_rows,
            "samples": [{k: v for k, v in row.items() if k not in ("baseline", "methodComparison")} for row in records],
        },
        "evaluation": {
            "trainingGroupValidationForL2Selection": group_validation,
            "independentTest": {
                "sampleCount": len(independent_results),
                "sourceGroupCount": len({r["sourceGroup"] for r in independent_results}),
                "confusionMatrix": confusion(independent_results) if independent_results and {r["label"] for r in independent_results} == {"PASS", "NG"} else None,
                "confusionMatrixReason": "Independent set contains PASS only; there is no held-out NG source group." if not independent_ng_groups else None,
                "results": pass001_split_results,
                "passCorrectAcceptanceRate": sum(r["predictedStatus"] == "PASS" for r in pass001_split_results) / len(pass001_split_results) if pass001_split_results else None,
            },
            "trainingSetBacktest": {
                "sampleCount": len(train_set_predictions),
                "sourceGroupCount": len({r["sourceGroup"] for r in train_set_predictions}),
                "confusionMatrix": confusion(train_set_predictions),
                "results": train_set_predictions,
                "isGeneralizationEvidence": False,
            },
            "allPredictions": records,
            "comparisons": [
                {
                    "sampleId": row["sourceId"],
                    "sourceGroup": row["sourceGroup"],
                    "side": row["side"],
                    "manualLabel": row["label"],
                    "split": row["split"],
                    "roiPx": [row["roiWidthPx"], row["roiHeightPx"]],
                    "cosineScore": row["baseline"]["cosine"] if row["baseline"] else None,
                    "cosineStatus": row["baseline"]["cosineStatus"] if row["baseline"] else None,
                    "cosineBestReference": row["baseline"]["cosineBestReference"] if row["baseline"] else None,
                    "patchSpatialTop5Anomaly": row["baseline"]["patchSpatialTop5Anomaly"] if row["baseline"] else None,
                    "patchDecision": "diagnostic_only_no_calibrated_threshold" if row["baseline"] else None,
                    "classifierPassProbability": row["passProbability"],
                    "classifierResult": row["predictedStatus"],
                    "correct": row["correct"],
                    "evidenceType": row["evidenceType"],
                    "mobileNetFeatureExtractionMs": row["featureExtractionMs"],
                    "classifierHeadInferenceMs": row["classifierHeadInferenceMs"],
                }
                for row in records
            ],
            "leftRightProbabilityDifference": {
                source_id: round(abs(items[0]["passProbability"] - items[1]["passProbability"]), 8)
                for source_id in sorted({row["sourceId"] for row in records})
                for items in [[r for r in records if r["sourceId"] == source_id]]
                if len(items) == 2
            },
        },
        "limitations": [
            f"The training data contain {len({r['sourceGroup'] for r in train_records if r['label'] == 'PASS'})} PASS and {len({r['sourceGroup'] for r in train_records if r['label'] == 'NG'})} NG source groups. ROI sides and frames are correlated observations, not independent people.",
            "No subject identifiers are available for every photo, so source groups are photo/video groups and may not represent distinct people.",
            "Vendor front and 360 video frames were already in the reference/patch bank and are training only, never independent test evidence.",
            "A small high-dimensional classifier may memorize people, garment appearance, shoe shape, crop scale, and capture conditions despite group-balanced L2 regularization.",
            "Pillow preprocessing approximates the production browser canvas resize; final live inference uses the existing ONNX preprocessing implementation.",
            "No 95% accuracy or production calibration claim is supported by this dataset.",
        ],
    }

    model_artifact = {
        "schemaVersion": 1,
        "modelVersion": model_version,
        "status": "experimental_uncalibrated",
        "backboneVersion": "torchvision-mobilenet_v3_small-imagenet1k_v1-features-onnx-v1",
        "preprocessingVersion": "rgb-letterbox-224-imagenet-normalize-v1",
        "featureDimension": 576,
        "weights": [round(float(value), 12) for value in model_weights],
        "bias": round(bias, 12),
        "decision": {
            "passAtOrAbove": PASS_THRESHOLD,
            "ngAtOrBelow": NG_THRESHOLD,
            "calibrationStatus": "uncalibrated_experimental_confidence_band",
            "minimumRoiWidthPx": 24,
            "minimumRoiHeightPx": 40,
        },
        "trainingSummary": {
            "trainingPassRois": report["dataset"]["trainingPassRois"],
            "trainingNgRois": report["dataset"]["trainingNgRois"],
            "trainingSourceGroups": sorted({r["sourceGroup"] for r in train_records}),
            "l2Lambda": selected_l2,
            "trainingDatasetSha256": hashlib.sha256(json.dumps([
                {k: row[k] for k in ("sourceId", "side", "label", "roiPixelBounds")}
                for row in records if row["split"] == "train"
            ], sort_keys=True).encode()).hexdigest(),
        },
    }
    output_model_path.parent.mkdir(parents=True, exist_ok=True)
    output_report_path.parent.mkdir(parents=True, exist_ok=True)
    output_model_path.write_text(json.dumps(model_artifact, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    output_report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    output_dataset_path.write_text(json.dumps(report["dataset"], ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    independent = report["evaluation"]["independentTest"]
    train_group_count = len({row["sourceGroup"] for row in train_records})
    test_predictions_text = ", ".join(
        "{}={} ({:.3f})".format(row["side"], row["predictedStatus"], row["passProbability"])
        for row in independent_results
    )
    summary = [
        f"# Phase 5-{9 if args.version == 'v1' else 11} Foot Classifier PoC",
        "",
        f"- Model: frozen MobileNetV3-Small 576-D embedding + L2 logistic head (`{model_artifact['modelVersion']}`).",
        f"- Training ROIs: {report['dataset']['trainingPassRois']} PASS / {report['dataset']['trainingNgRois']} NG; source groups: {train_group_count}.",
        f"- Held-out evaluation: {independent['sampleCount']} ROIs from {independent['sourceGroupCount']} source groups; outputs: {test_predictions_text}.",
        "- The held-out photos have been reviewed during prior development, so they are regression evidence and not a blind benchmark.",
        "- Vendor image/video references are training only because those sources were already present in the reference/patch banks.",
        "- Independent NG evidence is missing. The report does not estimate NG false-accept rate or claim 95% accuracy.",
        f"- Artifacts: `{output_model_path.relative_to(ROOT).as_posix()}`, `{output_dataset_path.relative_to(ROOT).as_posix()}`, `{output_report_path.relative_to(ROOT).as_posix()}`.",
    ]
    output_summary_path.write_text("\n".join(summary) + "\n", encoding="utf-8")
    print("Training complete:")
    print(f"  PASS/NG train ROIs: {report['dataset']['trainingPassRois']}/{report['dataset']['trainingNgRois']}")
    print(f"  held-out ROIs: {len(independent_results)} from {independent['sourceGroupCount']} source groups")
    print(f"  model saved: {output_model_path.relative_to(ROOT)}")
    print(f"  report saved: {output_report_path.relative_to(ROOT)}")
    for row in records:
        print(f"  {row['sourceId']} {row['side']} {row['label']} pPASS={row['passProbability']:.6f} => {row['predictedStatus']} [{row['split']}]")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Foot classifier training failed: {error}", file=sys.stderr)
        raise
