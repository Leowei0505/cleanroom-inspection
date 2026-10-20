"""Evaluate the teacher and experimental ONNX models on source-grouped manifest images."""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort


TEACHER_CLASSES = ["Gloves", "Vest", "goggles", "helmet", "mask", "safety_shoe"]
TRAINED_CLASSES = ["Gloves", "Vest", "goggles", "helmet", "mask", "cleanroom_shoe"]
TARGET_CLASS_ID = 5
CONFIDENCE = 0.25
NMS_IOU = 0.45


class Detector:
    def __init__(self, path: Path, size: int, names: list[str]):
        self.path = path.resolve()
        self.size = size
        self.names = names
        self.session = ort.InferenceSession(str(self.path), providers=["CPUExecutionProvider"])
        self.input = self.session.get_inputs()[0]
        self.output = self.session.get_outputs()[0]

    def predict(self, image_path: Path) -> dict:
        image = cv2.imread(str(image_path), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError(f"Could not decode image: {image_path}")
        height, width = image.shape[:2]
        started = time.perf_counter()
        scale = min(self.size / width, self.size / height)
        resized_width, resized_height = round(width * scale), round(height * scale)
        resized = cv2.resize(image, (resized_width, resized_height), interpolation=cv2.INTER_LINEAR)
        left = (self.size - resized_width) // 2
        top = (self.size - resized_height) // 2
        canvas = np.full((self.size, self.size, 3), 114, dtype=np.uint8)
        canvas[top:top + resized_height, left:left + resized_width] = resized
        tensor = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB).astype(np.float32).transpose(2, 0, 1)[None] / 255.0
        preprocess_ms = (time.perf_counter() - started) * 1000
        infer_started = time.perf_counter()
        raw = self.session.run([self.output.name], {self.input.name: tensor})[0]
        inference_ms = (time.perf_counter() - infer_started) * 1000
        post_started = time.perf_counter()
        detections = parse(raw, self.names, (width, height), scale, left, top, CONFIDENCE)
        low = parse(raw, self.names, (width, height), scale, left, top, 0.001)
        target = [row for row in detections if row["classId"] == TARGET_CLASS_ID]
        low_target = [row for row in low if row["classId"] == TARGET_CLASS_ID]
        return {
            "targetDetections": target,
            "maxTargetConfidence": max((row["confidence"] for row in low_target), default=0.0),
            "timingMs": {
                "preprocess": round(preprocess_ms, 2),
                "inference": round(inference_ms, 2),
                "postprocess": round((time.perf_counter() - post_started) * 1000, 2),
            },
            "outputName": self.output.name,
            "outputShape": list(raw.shape),
            "inputName": self.input.name,
            "inputShape": [1, 3, self.size, self.size],
        }


def parse(raw: np.ndarray, names: list[str], source: tuple[int, int], scale: float, left: int, top: int, threshold: float) -> list[dict]:
    if raw.ndim != 3 or raw.shape[0] != 1:
        raise ValueError(f"Unexpected output shape {raw.shape}")
    channels = 4 + len(names)
    rows = raw[0].T if raw.shape[1] == channels else raw[0]
    if rows.shape[1] != channels:
        raise ValueError(f"Expected {channels} channels, received {raw.shape}")
    width, height = source
    candidates = []
    for row in rows:
        scores = row[4:]
        class_id = int(scores.argmax())
        confidence = float(scores[class_id])
        if not np.isfinite(confidence) or confidence < threshold:
            continue
        cx, cy, box_width, box_height = map(float, row[:4])
        x1 = max(0.0, min(width, (cx - box_width / 2 - left) / scale))
        y1 = max(0.0, min(height, (cy - box_height / 2 - top) / scale))
        x2 = max(0.0, min(width, (cx + box_width / 2 - left) / scale))
        y2 = max(0.0, min(height, (cy + box_height / 2 - top) / scale))
        if x2 > x1 and y2 > y1:
            candidates.append({"classId": class_id, "className": names[class_id], "confidence": round(confidence, 6), "xyxy": [round(v, 2) for v in (x1, y1, x2, y2)]})
    kept = []
    for box in sorted(candidates, key=lambda item: item["confidence"], reverse=True):
        if not any(item["classId"] == box["classId"] and iou(item["xyxy"], box["xyxy"]) > NMS_IOU for item in kept):
            kept.append(box)
    return kept


def iou(a: list[float], b: list[float]) -> float:
    x1, y1 = max(a[0], b[0]), max(a[1], b[1])
    x2, y2 = min(a[2], b[2]), min(a[3], b[3])
    intersection = max(0, x2 - x1) * max(0, y2 - y1)
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - intersection
    return intersection / union if union > 0 else 0.0


def match_metrics(detections: list[dict], ground_truth: list[list[float]]) -> dict:
    unmatched = list(range(len(ground_truth)))
    true_positive = 0
    for detection in detections:
        overlaps = sorted(((iou(detection["xyxy"], ground_truth[index]), index) for index in unmatched), reverse=True)
        if overlaps and overlaps[0][0] >= 0.5:
            true_positive += 1
            unmatched.remove(overlaps[0][1])
    return {"truePositive": true_positive, "falsePositive": len(detections) - true_positive, "falseNegative": len(unmatched), "iouThreshold": 0.5}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, default=Path.home() / "Desktop/cleanroom-training/cleanroom-shoe-yolo-v2/manifest.json")
    parser.add_argument("--teacher-onnx", type=Path, default=Path(__file__).resolve().parents[2] / "public/models/ppe-six.onnx")
    parser.add_argument("--trained-onnx", type=Path, default=Path.home() / "Desktop/cleanroom-training/runs/cleanroom-shoe-yolov8n-poc-v2b/weights/last.onnx")
    parser.add_argument("--output", type=Path, default=Path.home() / "Desktop/cleanroom-training/runs/cleanroom-shoe-yolov8n-poc-v2b/phase5-cleanroom-shoe-evaluation.json")
    args = parser.parse_args()
    manifest_path = args.manifest.resolve()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    dataset_root = manifest_path.parent
    teacher = Detector(args.teacher_onnx, 640, TEACHER_CLASSES)
    trained = Detector(args.trained_onnx, 960, TRAINED_CLASSES)
    samples = []
    for row in manifest["samples"]:
        image_path = dataset_root / row["datasetImage"]
        label_path = dataset_root / row["datasetLabel"]
        ground_truth = []
        for line in label_path.read_text(encoding="utf-8").splitlines():
            class_id, cx, cy, box_width, box_height = map(float, line.split())
            if int(class_id) != TARGET_CLASS_ID:
                raise ValueError(f"Unexpected class id in {label_path}")
            image_width, image_height = row["imageWidth"], row["imageHeight"]
            ground_truth.append([(cx - box_width / 2) * image_width, (cy - box_height / 2) * image_height, (cx + box_width / 2) * image_width, (cy + box_height / 2) * image_height])
        teacher_result = teacher.predict(image_path)
        trained_result = trained.predict(image_path)
        trained_result["matchMetrics"] = match_metrics(trained_result["targetDetections"], ground_truth)
        samples.append({
            "sampleId": row["sampleId"], "sourceGroup": row["sourceGroup"], "labelEvidence": row["itemLabelEvidence"],
            "split": row["datasetSplit"], "imageSize": [row["imageWidth"], row["imageHeight"]],
            "groundTruthTargetBoxes": len(ground_truth), "teacherSafetyShoe": teacher_result, "trainedCleanroomShoe": trained_result,
            "evidenceLevel": "train_set_backtest" if row["datasetSplit"] == "train" else "known_ng_regression_not_blind",
        })
    result = {
        "schemaVersion": 1, "purpose": "exploratory detection evaluation; detections do not imply shoe compliance",
        "model": {"teacher": str(args.teacher_onnx.resolve()), "trained": str(args.trained_onnx.resolve()), "targetClassId": TARGET_CLASS_ID, "targetClassName": "cleanroom_shoe"},
        "config": {"confidenceThreshold": CONFIDENCE, "nmsIouThreshold": NMS_IOU, "iouMatchThreshold": 0.5, "teacherInputSize": 640, "trainedInputSize": 960, "runtime": "ONNX Runtime CPU"},
        "dataLimits": {"passSourceGroups": 1, "independentPassTestAvailable": False, "ngRegressionSources": 2, "ngRegressionBlind": False},
        "samples": samples,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(args.output.resolve()), "sampleCount": len(samples), "trainedPassPredictionsAt025": sum(len(row["trainedCleanroomShoe"]["targetDetections"]) for row in samples if row["labelEvidence"] == "CONFIRMED_PASS"), "knownNgFalseDetectionsAt025": sum(len(row["trainedCleanroomShoe"]["targetDetections"]) for row in samples if row["labelEvidence"] == "CONFIRMED_NG"), "independentPassTestAvailable": False}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
