#!/usr/bin/env python3
"""Train and leave-one-photo-out validate the user-reviewed mouth-coverage head."""

import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from scipy.optimize import minimize


ROOT = Path(__file__).resolve().parents[2]
DATA = Path.home() / "Desktop/Test1022/Test1022"
INDEX = DATA / "samples-index.json"
LABELS = Path(__file__).with_name("test1022-mouth-labels.json")
FEATURE_MODEL = ROOT / "public/models/mobilenetv3-small-imagenet1k-v1-features.onnx"
OUTPUT = ROOT / "public/models/mask-mouth-coverage-v1.json"
REPORT = Path.home() / "Desktop/cleanroom-training/mask-mouth-coverage-v1-report.json"
MEANS = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STDS = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def embed(session, path, roi):
    image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    bounds = (roi.get("quality") or {}).get("pixelBounds") or {}
    if bounds:
        left, top = int(bounds["x"]), int(bounds["y"])
        right, bottom = left + int(bounds["width"]), top + int(bounds["height"])
    else:
        left, top = round(roi["x"] * image.width), round(roi["y"] * image.height)
        right, bottom = left + round(roi["width"] * image.width), top + round(roi["height"] * image.height)
    crop = image.crop((left, top, right, bottom))
    if crop.width < 8 or crop.height < 8:
        raise ValueError(f"Mask ROI too small: {path}")
    scale = min(128 / crop.width, 128 / crop.height)
    resized = crop.resize((max(1, round(crop.width * scale)), max(1, round(crop.height * scale))), Image.Resampling.BILINEAR)
    canvas = Image.new("RGB", (128, 128), (127, 127, 127))
    canvas.paste(resized, ((128 - resized.width) // 2, (128 - resized.height) // 2))
    pixels = np.asarray(canvas.resize((224, 224), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    tensor = ((pixels - MEANS) / STDS).transpose(2, 0, 1)[None].astype(np.float32)
    vector = session.run([session.get_outputs()[0].name], {session.get_inputs()[0].name: tensor})[0].reshape(-1)
    norm = np.linalg.norm(vector)
    if vector.shape != (576,) or not np.isfinite(vector).all() or norm <= 1e-12:
        raise ValueError(f"Invalid MobileNet embedding: {path}")
    return vector / norm


def sigmoid(values):
    return 1 / (1 + np.exp(-np.clip(values, -40, 40)))


def fit(x, y):
    counts = Counter(y.astype(int).tolist())
    weights_by_class = {label: 0.5 / count for label, count in counts.items()}
    sample_weights = np.asarray([weights_by_class[int(label)] for label in y])
    dimension = x.shape[1]

    def objective(params):
        weights, bias = params[:dimension], params[dimension]
        logits = x @ weights + bias
        loss = np.logaddexp(0, logits) - y * logits
        total = float(np.sum(sample_weights * loss) + 1.0 * np.dot(weights, weights) / 2)
        residual = sample_weights * (sigmoid(logits) - y)
        return total, np.concatenate((x.T @ residual + weights, [np.sum(residual)]))

    result = minimize(objective, np.zeros(dimension + 1), jac=True, method="L-BFGS-B", options={"maxiter": 1000})
    if not result.success and result.status != 1:
        raise RuntimeError(result.message)
    return result.x[:-1], float(result.x[-1])


def main():
    labels = json.loads(LABELS.read_text(encoding="utf-8"))["labels"]
    indexed = json.loads(INDEX.read_text(encoding="utf-8-sig"))["samples"]
    by_path = {row["relativePath"]: row for row in indexed}
    if set(labels) != {path for path in by_path if path.startswith(("OK/", "NG/"))}:
        raise ValueError("Manual labels must cover exactly the authorized Test1022 OK/NG photos.")
    session = ort.InferenceSession(str(FEATURE_MODEL), providers=["CPUExecutionProvider"])
    records = []
    for relative_path, label in sorted(labels.items()):
        row = by_path[relative_path]
        analysis = row.get("analysis") or {}
        mask_roi = (((analysis.get("roiSet") or {}).get("subRois") or {}).get("mask") or {})
        roi = mask_roi.get("roi")
        image_path = Path(row["originalPath"])
        if not roi:
            points = (analysis.get("pose") or {}).get("landmarks") or {}
            names = ("leftEye", "rightEye", "leftEar", "rightEar", "nose", "mouthLeft", "mouthRight")
            visible = [points[name] for name in names if name in points and points[name].get("visibility", 0) >= 0.5]
            if len(visible) < 4:
                raise ValueError(f"No reliable face landmarks for {relative_path}")
            min_x, max_x = min(p["x"] for p in visible), max(p["x"] for p in visible)
            min_y, max_y = min(p["y"] for p in visible), max(p["y"] for p in visible)
            margin = max_x - min_x
            roi_x, roi_y = max(0, min_x - margin * 0.35), max(0, min_y - margin * 0.45)
            roi = {"x": roi_x, "y": roi_y,
                   "width": min(1 - roi_x, (max_x - min_x) + margin * 0.7),
                   "height": min(1 - roi_y, (max_y - min_y) + margin * 0.9)}
        if not roi or not image_path.is_file():
            raise ValueError(f"Missing reviewed face ROI or source image: {relative_path}")
        digest = hashlib.sha256(image_path.read_bytes()).hexdigest()
        records.append({"relativePath": relative_path, "sha256": digest, "label": int(label == "PASS"),
                        "staleIndexHash": digest != row.get("sha256"),
                        "embedding": embed(session, image_path, roi).tolist()})
    if set(Counter(row["label"] for row in records)) != {0, 1}:
        raise ValueError("Both PASS and NG examples are required.")

    vectors = np.asarray([row["embedding"] for row in records], dtype=np.float64)
    targets = np.asarray([row["label"] for row in records], dtype=np.float64)
    scores = []
    for held_out in range(len(records)):
        train_ids = [index for index in range(len(records)) if index != held_out]
        weights, bias = fit(vectors[train_ids], targets[train_ids])
        score = float(sigmoid(vectors[held_out] @ weights + bias))
        scores.append({"relativePath": records[held_out]["relativePath"], "label": int(targets[held_out]),
                       "score": round(score, 6)})
    positive_scores = [row["score"] for row in scores if row["label"] == 1]
    negative_scores = [row["score"] for row in scores if row["label"] == 0]
    threshold = round((min(positive_scores) + max(negative_scores)) / 2, 6) if min(positive_scores) > max(negative_scores) else 0.5
    for row in scores:
        row["prediction"] = "PASS" if row["score"] >= threshold else "NG"
    true_pass = sum(row["label"] == 1 and row["prediction"] == "PASS" for row in scores)
    false_ng = sum(row["label"] == 1 and row["prediction"] == "NG" for row in scores)
    true_ng = sum(row["label"] == 0 and row["prediction"] == "NG" for row in scores)
    false_pass = sum(row["label"] == 0 and row["prediction"] == "PASS" for row in scores)
    weights, bias = fit(vectors, targets)
    OUTPUT.write_text(json.dumps({
        "schemaVersion": "mask-mouth-coverage-linear-v1", "modelVersion": "mask-mouth-coverage-v1",
        "target": "mask_present_and_mouth_covered_nose_may_be_exposed",
        "featureModel": "torchvision-mobilenet_v3_small-imagenet1k_v1-features-onnx-v1",
        "featureDimension": 576, "weights": weights.tolist(), "bias": bias, "passThreshold": threshold,
        "training": {"sampleCount": len(records), "passCount": int(targets.sum()), "ngCount": int(len(targets) - targets.sum()),
                     "sourcePhotos": [row["relativePath"] for row in records]},
        "limitations": ["Only two visually confirmed no-mask NG photos are available.",
                        "Validation holds out one photo at a time; identities are not verified, so this is not person-independent validation."]
    }, separators=(",", ":")) + "\n", encoding="utf-8")
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps({
        "schemaVersion": "mask-mouth-coverage-report-v1", "reviewedSampleCount": len(records),
        "passCount": int(targets.sum()), "ngCount": int(len(targets) - targets.sum()),
        "leaveOnePhotoOut": {"threshold": threshold, "thresholdCalibration": "midpoint between positive and negative leave-one-photo-out score ranges; not independent validation",
                             "accuracy": round((true_pass + true_ng) / len(scores), 4), "truePass": true_pass,
                             "falseNg": false_ng, "trueNg": true_ng, "falsePass": false_pass, "results": scores},
        "labelSource": "visual review of each Test1022 face ROI; all 29 photos individually labeled",
        "limitations": ["Two NG examples only.", "No verified person identities; grouped by source photo only."]
        ,"staleIndexHashes": [row["relativePath"] for row in records if row["staleIndexHash"]]
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"model": str(OUTPUT), "report": str(REPORT), "leaveOnePhotoOut": {
        "accuracy": round((true_pass + true_ng) / len(scores), 4), "truePass": true_pass, "falseNg": false_ng,
        "trueNg": true_ng, "falsePass": false_pass}}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
