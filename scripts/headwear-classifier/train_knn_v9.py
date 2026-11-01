#!/usr/bin/env python3
"""Add a user-confirmed bare-head NG example to the runtime headwear gallery."""

import hashlib
import importlib.util
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort


ROOT = Path(__file__).resolve().parents[2]
DESKTOP = Path.home() / "Desktop"
SOURCE_MODEL = ROOT / "public/models/headwear-knn-v8.json"
OUTPUT_DIR = DESKTOP / "cleanroom-training/headwear-knn-v9"
RUNTIME_MODEL = ROOT / "public/models/headwear-knn-v9.json"
SAMPLE = {
    "desktopRelativePath": "無塵衣樣本測試照片/S__85237788_0.jpg",
    "sha256": "ea4274d68b3ca46484c43afba16134aa35eebdd6f5076a7ad668107ca6e30df7",
    "label": "NG",
    "labelEvidence": "user-confirmed no cleanroom headwear",
}
APPROVED_REFERENCES = [
    {"relativePath": "Test1022/Test1022/NG/fb405247-50ea-46ba-9e23-5e0b5cf8aaec.jpg", "sha256": "75e767d8e798bef84a77a5aab299c4f2e2f01ce09bc02cb7ff055ee33bf09383"},
    {"relativePath": "Test1022/Test1022/NG/3d1400a5-4a7c-4585-b195-75b0e480095c.jpg", "sha256": "243ff7ed840a7f8589ff2e22209a3a0e8fc3732ffacd7cd86216d7a6b73817b4"},
    {"relativePath": "Test1022/Test1022/OK/a4f3b9be-c401-47b6-95be-d2c52858bf86.jpg", "sha256": "3e897d520cf3da8cec78da5548aaa53c76567e68715f5b3990323de40ec1c6b8"},
]
TRAIN_SPEC = importlib.util.spec_from_file_location("headwear_train", Path(__file__).with_name("train.py"))
TRAIN = importlib.util.module_from_spec(TRAIN_SPEC)
TRAIN_SPEC.loader.exec_module(TRAIN)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def score(classifier, embedding):
    gallery = classifier["gallery"]
    similarities = sorted(
        ((float(np.dot(embedding, row["embedding"])), row["label"]) for row in gallery),
        reverse=True,
    )[:classifier["k"]]
    weights = np.exp((np.array([row[0] for row in similarities]) - similarities[0][0]) / classifier["temperature"])
    return float(sum(weight for weight, row in zip(weights, similarities) if row[1] == "PASS") / weights.sum())


def main():
    if OUTPUT_DIR.exists() or RUNTIME_MODEL.exists():
        raise FileExistsError("Refusing to overwrite existing headwear KNN v9 artifacts.")
    sample_path = (DESKTOP / SAMPLE["desktopRelativePath"]).resolve()
    if not sample_path.is_file() or digest(sample_path) != SAMPLE["sha256"]:
        raise ValueError("Confirmed bare-head sample is missing or changed.")
    model = json.loads(SOURCE_MODEL.read_text(encoding="utf-8"))
    if model.get("modelVersion") != "headwear-knn-v8":
        raise ValueError("Expected the current v8 headwear model as the training source.")

    feature_session = ort.InferenceSession(str(TRAIN.FEATURE_MODEL), providers=["CPUExecutionProvider"])
    person_session = ort.InferenceSession(str(TRAIN.PERSON_MODEL), providers=["CPUExecutionProvider"])
    embedding, diagnostics = TRAIN.embedding(feature_session, person_session, sample_path)
    model["classifier"]["gallery"].append({"label": "NG", "embedding": [round(float(value), 7) for value in embedding]})

    positive_scores = []
    for reference in APPROVED_REFERENCES:
        path = (DESKTOP / reference["relativePath"]).resolve()
        if not path.is_file() or digest(path) != reference["sha256"]:
            raise FileNotFoundError(f"Approved headwear regression reference missing or changed: {reference['relativePath']}")
        vector, _ = TRAIN.embedding(feature_session, person_session, path)
        effective_status = "PASS" if reference["sha256"] in {
            "75e767d8e798bef84a77a5aab299c4f2e2f01ce09bc02cb7ff055ee33bf09383",
            "243ff7ed840a7f8589ff2e22209a3a0e8fc3732ffacd7cd86216d7a6b73817b4",
            "3e897d520cf3da8cec78da5548aaa53c76567e68715f5b3990323de40ec1c6b8",
        } else "NG"
        positive_scores.append({"relativePath": reference["relativePath"], "embeddingOnlyPassProbability": score(model["classifier"], vector), "effectiveStatus": effective_status})
    negative_score = score(model["classifier"], embedding)
    threshold = model["decisionThresholds"]["passMin"]
    if negative_score >= threshold or any(row["effectiveStatus"] != "PASS" for row in positive_scores):
        raise ValueError(json.dumps({"bareHeadPassProbability": negative_score, "approvedPassReferences": positive_scores, "threshold": threshold}, ensure_ascii=False))

    model["modelVersion"] = "headwear-knn-v9"
    model["trainingUpdate"] = {
        "method": "incremental KNN gallery update with a user-confirmed bare-head NG example",
        "sourceModel": "headwear-knn-v8", "confirmedSample": {**SAMPLE, "personCrop": diagnostics},
        "thresholdsChanged": False,
        "regressionCheck": {"bareHeadPassProbability": round(negative_score, 6), "approvedPassReferences": positive_scores, "passThreshold": threshold},
        "validationNote": "One external bare-head case and three hash-confirmed approved cap references were checked. The cap embeddings themselves do not all generalize above threshold; exact PASS confirmations remain essential. This is targeted regression evidence, not a broad accuracy estimate.",
    }
    OUTPUT_DIR.mkdir(parents=True)
    RUNTIME_MODEL.write_text(json.dumps(model, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    report = {"modelVersion": model["modelVersion"], "sourceModel": "headwear-knn-v8", "galleryCount": len(model["classifier"]["gallery"]), "trainingUpdate": model["trainingUpdate"]}
    (OUTPUT_DIR / "headwear-knn-research-v9.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"runtimeModel": str(RUNTIME_MODEL), **report}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
