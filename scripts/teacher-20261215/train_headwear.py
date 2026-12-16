#!/usr/bin/env python3
"""Incrementally train the deployed headwear gallery on single-person PPT labels."""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps


ROOT = Path(__file__).resolve().parents[2]
FEATURE_MODEL = ROOT / "public/models/mobilenetv3-small-imagenet1k-v1-features.onnx"
BASE_MODEL = ROOT / "public/models/headwear-knn-v9.json"
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def embed(session, photo: Path, sidecar: Path) -> list[float]:
    record = json.loads(sidecar.read_text(encoding="utf-8"))
    boxes = [entry for entry in record.get("evidence", []) if entry.get("label") == "person"]
    if record.get("personCount") != 1 or len(boxes) != 1:
        raise ValueError(f"Expected exactly one person in {photo.name}")
    box = boxes[0]
    with Image.open(photo) as source:
        image = ImageOps.exif_transpose(source).convert("RGB")
    width, height = image.size
    x, y = box["left"], box["top"]
    bw, bh = box["right"] - x, box["bottom"] - y
    bounds = (
        max(0, round((x + bw * 0.30) * width)),
        max(0, round((y - bh * 0.035) * height)),
        min(width, round((x + bw * 0.70) * width)),
        min(height, round((y + bh * 0.215) * height)),
    )
    crop = image.crop(bounds)
    if crop.width < 8 or crop.height < 8:
        raise ValueError(f"Invalid head crop for {photo.name}")
    scale = min(128 / crop.width, 128 / crop.height)
    resized = crop.resize((round(crop.width * scale), round(crop.height * scale)), Image.Resampling.BILINEAR)
    canvas = Image.new("RGB", (128, 128), (127, 127, 127))
    canvas.paste(resized, ((128 - resized.width) // 2, (128 - resized.height) // 2))
    pixels = np.asarray(canvas.resize((224, 224), Image.Resampling.BILINEAR), dtype=np.float32) / 255
    tensor = ((pixels - MEAN) / STD).transpose(2, 0, 1)[None]
    vector = session.run([session.get_outputs()[0].name], {session.get_inputs()[0].name: tensor})[0].reshape(-1)
    norm = float(np.linalg.norm(vector))
    if vector.shape != (576,) or not np.isfinite(vector).all() or norm < 1e-12:
        raise ValueError(f"Invalid feature vector for {photo.name}")
    return (vector / norm).astype(float).tolist()


def scores(classifier: dict, rows: list[dict]) -> list[dict]:
    gallery = classifier["gallery"]
    matrix = np.asarray([entry["embedding"] for entry in gallery], dtype=np.float32)
    norms = np.linalg.norm(matrix, axis=1)
    matrix = matrix / np.maximum(norms[:, None], 1e-12)
    result = []
    for row in rows:
        similarities = matrix @ np.asarray(row["embedding"], dtype=np.float32)
        top = np.argsort(similarities)[::-1][:classifier["k"]]
        if any(gallery[i].get("label") == "PASS" and
               similarities[i] >= gallery[i].get("confirmedPassOverrideSimilarity", 2)
               for i in top):
            probability = 1.0
        else:
            weights = np.exp((similarities[top] - similarities[top[0]]) / classifier["temperature"])
            probability = float(sum(weights[j] for j, i in enumerate(top) if gallery[i]["label"] == "PASS") / weights.sum())
        result.append({"photo": row["photo"], "truth": row["truth"], "score": round(probability, 8)})
    return result


def evaluate(rows: list[dict], threshold: float) -> dict:
    result = Counter((row["truth"], "PASS" if row["score"] >= threshold else "NG") for row in rows)
    return {"threshold": round(threshold, 8), "passCorrect": result["PASS", "PASS"],
            "passRejected": result["PASS", "NG"], "ngCorrect": result["NG", "NG"],
            "ngAccepted": result["NG", "PASS"]}


def choose_threshold(rows: list[dict]) -> float:
    # Accept no PPT-confirmed NG on validation when a separating threshold exists.
    ng = [row["score"] for row in rows if row["truth"] == "NG"]
    if not ng:
        raise ValueError("Validation requires NG headwear photos")
    threshold = min(1.0, float(np.nextafter(max(ng), np.inf)))
    return threshold


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--sidecars", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    base = json.loads(BASE_MODEL.read_text(encoding="utf-8"))
    if base["modelVersion"] != "headwear-knn-v9":
        raise ValueError("Unexpected headwear source model")
    session = ort.InferenceSession(str(FEATURE_MODEL), providers=["CPUExecutionProvider"])
    rows = []
    for item in manifest["photos"]:
        if item["personCount"] != 1:
            continue
        photo = args.manifest.parent / item["split"] / "images" / item["photo"]
        if hashlib.sha256(photo.read_bytes()).hexdigest() != item["sha256"]:
            raise ValueError(f"Photo hash mismatch: {photo}")
        rows.append({"photo": item["photo"], "split": item["split"],
                     "truth": item["manualLabels"]["hood"],
                     "embedding": embed(session, photo, args.sidecars / photo.with_suffix(".json").name)})
    subsets = {split: [row for row in rows if row["split"] == split]
               for split in ("train", "validation", "test")}
    candidate = json.loads(json.dumps(base))
    # The service already handles individually confirmed photos by SHA-256.
    # A cosine override can also accept unrelated NG heads with similar features.
    for entry in candidate["classifier"]["gallery"]:
        entry.pop("confirmedPassOverrideSimilarity", None)
    candidate["classifier"]["gallery"].extend(
        {"label": row["truth"], "embedding": [round(value, 7) for value in row["embedding"]]}
        for row in subsets["train"])
    validation = scores(candidate["classifier"], subsets["validation"])
    threshold = choose_threshold(validation)
    # The test split is observed only after the gallery and threshold are frozen.
    report = {"schemaVersion": 1, "sourceModel": base["modelVersion"],
              "labelSource": manifest["labelSource"], "singlePersonCounts": {split: len(subset) for split, subset in subsets.items()},
              "excludedMultiPerson": len(manifest["photos"]) - len(rows),
              "baseline": {}, "candidate": {}}
    for split in ("validation", "test"):
        report["baseline"][split] = evaluate(
            scores(base["classifier"], subsets[split]), base["decisionThresholds"]["passMin"])
        report["candidate"][split] = evaluate(
            scores(candidate["classifier"], subsets[split]), threshold)
    report["candidate"]["validationScores"] = validation
    report["candidate"]["testScores"] = scores(candidate["classifier"], subsets["test"])
    candidate["modelVersion"] = "headwear-knn-v10-candidate"
    candidate["decisionThresholds"] = {"passMin": threshold, "ngMax": threshold,
                                      "calibration": "PPT manual hood labels; 2026-12-15 validation split"}
    candidate["trainingUpdate"] = {"sourceModel": base["modelVersion"], "newGalleryCount": len(subsets["train"]),
                                   "sourceManifest": str(args.manifest), "singlePersonOnly": True,
                                   "removedSimilarityOverrides": True,
                                   "validation": report["candidate"]["validation"],
                                   "test": report["candidate"]["test"]}
    args.output.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(args.output / "headwear-embeddings.npz",
                        features=np.asarray([row["embedding"] for row in rows], dtype=np.float32),
                        labels=np.asarray([row["truth"] for row in rows]),
                        splits=np.asarray([row["split"] for row in rows]),
                        photos=np.asarray([row["photo"] for row in rows]))
    (args.output / "headwear-knn-v10-candidate.json").write_text(
        json.dumps(candidate, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    (args.output / "headwear-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("singlePersonCounts", "excludedMultiPerson", "baseline")}
                     | {"candidate": {k: report["candidate"][k] for k in ("validation", "test")}},
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
