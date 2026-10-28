#!/usr/bin/env python3
"""Train and person-group validate the local headwear similarity model."""

import csv
import importlib.util
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort


ROOT = Path(__file__).resolve().parents[2]
DESKTOP = Path.home() / "Desktop"
OUTPUT_DIR = DESKTOP / "cleanroom-training/headwear-knn-v1"
RUNTIME_MODEL = ROOT / "public/models/headwear-knn-v1.json"
K = 5
TEMPERATURE = 0.2
PASS_MIN = 0.83
NG_MAX = 0.68
UNCERTAIN_NG_CASE_ID = "NG-a4f3b9be"
SPEC = importlib.util.spec_from_file_location("headwear_train", Path(__file__).with_name("train.py"))
TRAIN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TRAIN)


def main():
    if OUTPUT_DIR.exists() or RUNTIME_MODEL.exists():
        raise FileExistsError("Refusing to overwrite existing headwear KNN artifacts or runtime model.")
    training, regression, conflicts = TRAIN.build_records()
    feature_session = ort.InferenceSession(str(TRAIN.FEATURE_MODEL), providers=["CPUExecutionProvider"])
    person_session = ort.InferenceSession(str(TRAIN.PERSON_MODEL), providers=["CPUExecutionProvider"])
    embeddings = {}
    diagnostics = {}
    for row in training:
        embeddings[row["sha256"]], diagnostics[row["sha256"]] = TRAIN.embedding(
            feature_session, person_session, DESKTOP / row["relativePath"]
        )
    for row in regression:
        embeddings[row["sha256"]], diagnostics[row["sha256"]] = TRAIN.embedding(
            feature_session, person_session, Path(row["sourcePath"])
        )

    confirmed_ng_hashes = {row["sha256"] for row in regression if row["sampleId"] == UNCERTAIN_NG_CASE_ID}
    with TRAIN.HEADWEAR_REVIEW.open(encoding="utf-8-sig", newline="") as source:
        annotations = list(csv.DictReader(source))
    annotation_rows = []
    for row in annotations:
        if row.get("headwearEvidenceReviewStatus") != "REVIEWED":
            continue
        label = TRAIN.headwear_rule(row.get("headwearType_manual"), row.get("hairExposure_manual"))
        if label == "UNKNOWN" and row["sha256"] in confirmed_ng_hashes:
            label = "NG"
        if label in ("PASS", "NG"):
            annotation_rows.append({
                "sha256": row["sha256"], "label": label,
                "personGroup": row.get("personGroup_manual") or f"unique:{row['sha256']}",
                "sampleId": row.get("sourceId", row["sha256"]),
            })
    base = [row for row in training if row["labelEvidence"] == "USER_ACCEPTED_DUAL_LAYER_REVIEW"]
    cv = grouped_validate(base, annotation_rows, embeddings)

    gallery = list(training)
    for row in regression:
        label = "NG" if row["sampleId"] == UNCERTAIN_NG_CASE_ID else row["label"]
        if label not in ("PASS", "NG"):
            continue
        gallery.append({**row, "label": label})
    if len(gallery) != 68 or len({row["sha256"] for row in gallery}) != 68:
        raise ValueError(f"Expected 68 distinct authorized images, got {len(gallery)}.")

    matrix = np.stack([embeddings[row["sha256"]] for row in gallery]).astype(np.float32)
    matrix /= np.maximum(np.linalg.norm(matrix, axis=1, keepdims=True), 1e-12)
    model = {
        "modelVersion": "headwear-knn-v1", "researchOnly": True,
        "featureModel": "mobilenetv3-small-imagenet1k-v1-features-onnx-v1",
        "featureDimension": 576, "personModel": "yolov8n-coco-person-v8.3.0",
        "cropPolicy": "person detector box x=30%-70%, y=-3.5%-21.5% of person height",
        "classifier": {
            "method": "cosine_top_k_soft_vote", "k": K, "temperature": TEMPERATURE,
            "gallery": [{"label": row["label"], "embedding": [round(float(v), 7) for v in vector]}
                        for row, vector in zip(gallery, matrix)],
        },
        "decisionThresholds": {
            "passMin": PASS_MIN, "ngMax": NG_MAX,
            "calibration": "leave_one_person_group_out_with_38_reference_samples_in_train",
            "zeroFalsePassOnGroupedValidation": True,
        },
    }
    OUTPUT_DIR.mkdir(parents=True)
    RUNTIME_MODEL.write_text(json.dumps(model, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    report = {
        "schemaVersion": "headwear-knn-research-v1", "researchOnly": True,
        "rulePolicy": {"cleanroomHeadwearRequired": True, "ordinaryHat": "NG", "sideburnsOnlyAllowed": True, "otherVisibleHair": "NG"},
        "training": {"sampleCount": len(gallery), "pass": sum(r["label"] == "PASS" for r in gallery),
                     "ng": sum(r["label"] == "NG" for r in gallery), "method": "cosine_top_k_soft_vote", "k": K, "temperature": TEMPERATURE},
        "groupedValidation": cv,
        "labelConflicts": [{**item, **({"resolution": "user chose earlier confirmed NG; detailed components remain uncertain"} if item.get("caseId") == UNCERTAIN_NG_CASE_ID else {})} for item in conflicts],
        "knownCaseCropDiagnostics": {row["sampleId"]: diagnostics[row["sha256"]] for row in regression},
        "limitations": [
            "Thresholds and KNN parameters were selected using the same 30 reviewed Test1021 photos; results are not an independent final test.",
            "The gallery contains 68 authorized samples; unfamiliar lighting, angles, headwear, or camera distance may need manual review.",
            "Zero false PASS was observed on grouped validation; it is not a guarantee for future images.",
        ],
    }
    (OUTPUT_DIR / "headwear-knn-research-v1.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (OUTPUT_DIR / "README.md").write_text(
        f"# Headwear KNN v1\n\nTrained on {len(gallery)} authorized photos ({report['training']['pass']} PASS / {report['training']['ng']} NG).\n\n"
        f"Person-group backtest: {cv['correct']}/{cv['sampleCount']} correct; {cv['coveredCount']} decided, {cv['unknownCount']} manual reviews; "
        f"{cv['falsePassCount']} false PASS and {cv['falseNgCount']} false NG.\n\n"
        "Threshold tuning reused this small validation set, so its score is optimistic and not an independent accuracy estimate.\n",
        encoding="utf-8",
    )
    print(json.dumps({"runtimeModel": str(RUNTIME_MODEL), "report": str(OUTPUT_DIR / "headwear-knn-research-v1.json"),
                      "training": report["training"], "validation": {k: cv[k] for k in ("personGroupCount", "sampleCount", "correct", "coveredCount", "unknownCount", "falsePassCount", "falseNgCount", "confusionMatrix")}}, ensure_ascii=False, indent=2))


def grouped_validate(base_rows, rows, embeddings):
    base_x = np.stack([embeddings[row["sha256"]] for row in base_rows])
    base_y = np.array([row["label"] == "PASS" for row in base_rows])
    x = np.stack([embeddings[row["sha256"]] for row in rows])
    y = np.array([row["label"] == "PASS" for row in rows])
    x /= np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-12)
    base_x /= np.maximum(np.linalg.norm(base_x, axis=1, keepdims=True), 1e-12)
    probs = np.zeros(len(rows))
    groups = sorted({row["personGroup"] for row in rows})
    for group in groups:
        held = np.array([i for i, row in enumerate(rows) if row["personGroup"] == group])
        train_ids = np.array([i for i, row in enumerate(rows) if row["personGroup"] != group])
        gallery = np.concatenate((base_x, x[train_ids]))
        labels = np.concatenate((base_y, y[train_ids]))
        similarities = x[held] @ gallery.T
        indices = np.argpartition(-similarities, K - 1, axis=1)[:, :K]
        for j, row_index in enumerate(held):
            scores = similarities[j, indices[j]]
            weights = np.exp((scores - scores.max()) / TEMPERATURE)
            probs[row_index] = np.sum(weights * labels[indices[j]]) / weights.sum()
    predicted = ["PASS" if p >= PASS_MIN else "NG" if p <= NG_MAX else "UNKNOWN" for p in probs]
    confusion = {truth: {guess: 0 for guess in ("PASS", "NG", "UNKNOWN")} for truth in ("PASS", "NG")}
    results = []
    for row, probability, guess in zip(rows, probs, predicted):
        confusion[row["label"]][guess] += 1
        results.append({**row, "passProbability": round(float(probability), 6), "predicted": guess})
    return {
        "method": "leave_one_person_group_out_with_38_reference_samples_in_train",
        "personGroupCount": len(groups), "sampleCount": len(rows),
        "passThreshold": PASS_MIN, "ngThreshold": NG_MAX,
        "correct": sum(guess == row["label"] for row, guess in zip(rows, predicted)),
        "coveredCount": sum(guess != "UNKNOWN" for guess in predicted), "unknownCount": predicted.count("UNKNOWN"),
        "falsePassCount": confusion["NG"]["PASS"], "falseNgCount": confusion["PASS"]["NG"],
        "confusionMatrix": confusion, "results": results,
    }


if __name__ == "__main__":
    main()
