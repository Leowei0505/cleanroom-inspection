#!/usr/bin/env python3
"""Incrementally add user-confirmed PASS cap examples to the runtime KNN gallery."""

import hashlib
import importlib.util
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort


ROOT = Path(__file__).resolve().parents[2]
DESKTOP = Path.home() / "Desktop"
SOURCE_MODEL = ROOT / "public/models/headwear-knn-v7.json"
OUTPUT_DIR = DESKTOP / "cleanroom-training/headwear-knn-v8"
RUNTIME_MODEL = ROOT / "public/models/headwear-knn-v8.json"
CONFIRMED_PASS_CAPS = [
    {
        "relativePath": "Test1022/Test1022/NG/fb405247-50ea-46ba-9e23-5e0b5cf8aaec.jpg",
        "sha256": "75e767d8e798bef84a77a5aab299c4f2e2f01ce09bc02cb7ff055ee33bf09383",
    },
    {
        "relativePath": "Test1022/Test1022/NG/3d1400a5-4a7c-4585-b195-75b0e480095c.jpg",
        "sha256": "243ff7ed840a7f8589ff2e22209a3a0e8fc3732ffacd7cd86216d7a6b73817b4",
    },
    {
        "relativePath": "Test1022/Test1022/OK/a4f3b9be-c401-47b6-95be-d2c52858bf86.jpg",
        "sha256": "3e897d520cf3da8cec78da5548aaa53c76567e68715f5b3990323de40ec1c6b8",
    },
]
TRAIN_SPEC = importlib.util.spec_from_file_location("headwear_train", Path(__file__).with_name("train.py"))
TRAIN = importlib.util.module_from_spec(TRAIN_SPEC)
TRAIN_SPEC.loader.exec_module(TRAIN)


def main():
    if OUTPUT_DIR.exists() or RUNTIME_MODEL.exists():
        raise FileExistsError("Refusing to overwrite existing headwear KNN v8 artifacts.")
    model = json.loads(SOURCE_MODEL.read_text(encoding="utf-8"))
    if model.get("modelVersion") != "headwear-knn-v7":
        raise ValueError("Expected the current v7 headwear model as the incremental training source.")
    feature_session = ort.InferenceSession(str(TRAIN.FEATURE_MODEL), providers=["CPUExecutionProvider"])
    person_session = ort.InferenceSession(str(TRAIN.PERSON_MODEL), providers=["CPUExecutionProvider"])
    added, diagnostics = [], {}
    known_hashes = {
        "75e767d8e798bef84a77a5aab299c4f2e2f01ce09bc02cb7ff055ee33bf09383",
        *(sample["sha256"] for sample in model.get("trainingUpdate", {}).get("confirmedSamples", [])),
    }
    for sample in CONFIRMED_PASS_CAPS:
        path = (DESKTOP / sample["relativePath"]).resolve()
        if not path.is_relative_to(DESKTOP.resolve()) or not path.is_file() or digest(path) != sample["sha256"]:
            raise ValueError(f"Confirmed PASS sample is missing or changed: {sample['relativePath']}")
        if sample["sha256"] in known_hashes:
            continue
        embedding, diagnostics[sample["sha256"]] = TRAIN.embedding(feature_session, person_session, path)
        vector = embedding / max(float(np.linalg.norm(embedding)), 1e-12)
        model["classifier"]["gallery"].append({
            "label": "PASS", "embedding": [round(float(value), 7) for value in vector],
        })
        known_hashes.add(sample["sha256"])
        added.append({**sample, "label": "PASS", "labelScope": "headwear only; image folder label is not reused"})

    if not added:
        raise ValueError("No new user-confirmed cap sample was added to the gallery.")
    model["modelVersion"] = "headwear-knn-v8"
    model["decisionThresholds"]["calibration"] = "v7 thresholds retained; a distant black-cap PASS reference was added to the gallery"
    model["trainingUpdate"] = {
        "method": "incremental KNN gallery update from user-confirmed cap PASS examples",
        "sourceModel": "headwear-knn-v7", "confirmedSamples": added,
        "confirmedSampleDiagnostics": diagnostics,
        "thresholdsChanged": False,
        "validationNote": "The previous grouped validation could not be rerun because its Test1021 image inputs are missing; this step verifies only the added photo's exact-feature gallery match.",
    }
    OUTPUT_DIR.mkdir(parents=True)
    RUNTIME_MODEL.write_text(json.dumps(model, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    report = {
        "modelVersion": model["modelVersion"], "sourceModel": "headwear-knn-v7",
        "galleryCount": len(model["classifier"]["gallery"]), "addedSamples": added,
        "thresholds": model["decisionThresholds"], "thresholdsChanged": False,
        "diagnostics": diagnostics,
        "validation": "Exact source sample was added as a normalized PASS feature vector. Full grouped validation was not run because prior Test1021 image inputs are unavailable.",
    }
    (OUTPUT_DIR / "headwear-knn-research-v8.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"runtimeModel": str(RUNTIME_MODEL), "report": str(OUTPUT_DIR / "headwear-knn-research-v8.json"),
                      "galleryCount": report["galleryCount"], "addedSamples": len(added), "thresholdsChanged": False}, ensure_ascii=False, indent=2))


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


if __name__ == "__main__":
    main()
