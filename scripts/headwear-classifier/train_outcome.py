#!/usr/bin/env python3
"""Fit and person-group validate the headwear PASS/NG outcome classifier."""

import csv
import importlib.util
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort


ROOT = Path(__file__).resolve().parents[2]
DESKTOP = Path.home() / "Desktop"
OUTPUT_DIR = DESKTOP / "cleanroom-training/headwear-poc-v6"
RUNTIME_MODEL = ROOT / "public/models/headwear-outcome-linear-v1.json"
L2 = 0.003
UNCERTAIN_NG_CASE_ID = "NG-a4f3b9be"  # The user reconfirmed its earlier NG decision.
SPEC = importlib.util.spec_from_file_location("headwear_train", Path(__file__).with_name("train.py"))
TRAIN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TRAIN)


def label_for_annotation(row, confirmed_ng_hashes):
    label = TRAIN.headwear_rule(row.get("headwearType_manual"), row.get("hairExposure_manual"))
    return "NG" if label == "UNKNOWN" and row.get("sha256") in confirmed_ng_hashes else label


def grouped_validation(base_rows, annotations, features_by_hash, confirmed_ng_hashes):
    rows = []
    for annotation in annotations:
        label = label_for_annotation(annotation, confirmed_ng_hashes)
        if annotation.get("headwearEvidenceReviewStatus") != "REVIEWED" or label not in ("PASS", "NG"):
            continue
        rows.append({
            "sampleId": annotation["sourceId"], "sha256": annotation["sha256"],
            "relativePath": annotation["relativePath"], "label": label,
            "personGroup": annotation.get("personGroup_manual") or f"unique:{annotation['sha256']}",
        })
    if len(rows) < 2 or any(row["sha256"] not in features_by_hash for row in rows):
        raise ValueError("Grouped validation is missing reviewed headwear samples or features.")

    base_features = np.stack([features_by_hash[row["sha256"]] for row in base_rows])
    base_labels = np.array([1.0 if row["label"] == "PASS" else 0.0 for row in base_rows])
    features = np.stack([features_by_hash[row["sha256"]] for row in rows])
    probabilities = np.zeros(len(rows), dtype=np.float64)
    groups = sorted({row["personGroup"] for row in rows})
    for group in groups:
        held_out = np.array([i for i, row in enumerate(rows) if row["personGroup"] == group])
        train_ids = np.array([i for i, row in enumerate(rows) if row["personGroup"] != group])
        fit_features = np.concatenate((base_features, features[train_ids]))
        fit_labels = np.concatenate((base_labels, np.array([1.0 if rows[i]["label"] == "PASS" else 0.0 for i in train_ids])))
        weights, bias, _ = TRAIN.fit_logistic(fit_features, fit_labels, regularization=L2)
        logits = features[held_out] @ weights + bias
        probabilities[held_out] = 1 / (1 + np.exp(-np.clip(logits, -40, 40)))

    choices = []
    for pass_min in np.arange(0.35, 0.801, 0.01):
        for ng_max in np.arange(0.20, 0.651, 0.01):
            if ng_max >= pass_min:
                continue
            predictions = [predict_status(value, pass_min, ng_max) for value in probabilities]
            false_pass = sum(pred == "PASS" and row["label"] == "NG" for pred, row in zip(predictions, rows))
            if false_pass:
                continue
            false_ng = sum(pred == "NG" and row["label"] == "PASS" for pred, row in zip(predictions, rows))
            covered = sum(pred != "UNKNOWN" for pred in predictions)
            correct = sum(pred == row["label"] for pred, row in zip(predictions, rows))
            choices.append((covered, correct, -false_ng, pass_min, ng_max, predictions))
    if not choices:
        raise ValueError("No threshold pair avoids false PASS on person-group validation.")
    choices.sort(key=lambda item: (item[0], item[1], item[2], item[3] - item[4]), reverse=True)
    covered, correct, negative_false_ng, pass_min, ng_max, predictions = choices[0]
    confusion = {truth: {guess: 0 for guess in ("PASS", "NG", "UNKNOWN")} for truth in ("PASS", "NG")}
    results = []
    for row, probability, predicted in zip(rows, probabilities, predictions):
        confusion[row["label"]][predicted] += 1
        results.append({**row, "passProbability": round(float(probability), 6), "predicted": predicted})
    return {
        "method": "leave_one_person_group_out_with_38_reference_samples_in_train",
        "personGroupCount": len(groups), "sampleCount": len(rows),
        "passThreshold": round(float(pass_min), 2), "ngThreshold": round(float(ng_max), 2),
        "thresholdSelection": "maximum coverage with zero false PASS on grouped out-of-fold predictions",
        "correct": correct, "coveredCount": covered, "unknownCount": len(rows) - covered,
        "falsePassCount": 0, "falseNgCount": -negative_false_ng,
        "confusionMatrix": confusion, "results": results,
    }


def predict_status(probability, pass_min, ng_max):
    return "PASS" if probability >= pass_min else "NG" if probability <= ng_max else "UNKNOWN"


def main():
    if OUTPUT_DIR.exists() or RUNTIME_MODEL.exists():
        raise FileExistsError("Refusing to overwrite existing headwear training artifacts or runtime model.")
    training, regression, label_conflicts = TRAIN.build_records()
    session = ort.InferenceSession(str(TRAIN.FEATURE_MODEL), providers=["CPUExecutionProvider"])
    person_session = ort.InferenceSession(str(TRAIN.PERSON_MODEL), providers=["CPUExecutionProvider"])
    train_embeddings = [TRAIN.embedding(session, person_session, DESKTOP / row["relativePath"]) for row in training]
    test_embeddings = [TRAIN.embedding(session, person_session, Path(row["sourcePath"])) for row in regression]
    features_by_hash = {row["sha256"]: vector for row, (vector, _) in zip(training, train_embeddings)}
    features_by_hash.update({row["sha256"]: vector for row, (vector, _) in zip(regression, test_embeddings)})
    confirmed_ng_hashes = {row["sha256"] for row in regression if row["sampleId"] == UNCERTAIN_NG_CASE_ID}

    base_rows = [row for row in training if row["labelEvidence"] == "USER_ACCEPTED_DUAL_LAYER_REVIEW"]
    with TRAIN.HEADWEAR_REVIEW.open(encoding="utf-8-sig", newline="") as source:
        annotations = list(csv.DictReader(source))
    validation = grouped_validation(base_rows, annotations, features_by_hash, confirmed_ng_hashes)
    thresholds = {"passMin": validation["passThreshold"], "ngMax": validation["ngThreshold"]}

    final_training = list(training)
    for row in regression:
        label = "NG" if row["sampleId"] == UNCERTAIN_NG_CASE_ID else row["label"]
        if label not in ("PASS", "NG"):
            continue
        final_training.append({
            **row,
            "relativePath": str(Path(row["sourcePath"]).resolve().relative_to(DESKTOP.resolve())),
            "label": label,
            "labelEvidence": "USER_RECONFIRMED_OLD_NG" if row["sampleId"] == UNCERTAIN_NG_CASE_ID else row["labelEvidence"],
            "sourceGroup": "Test1021-confirmed-regression-final-training",
            "split": "final_train",
        })
    if len(final_training) != 68 or len({row["sha256"] for row in final_training}) != len(final_training):
        raise ValueError(f"Expected 68 distinct authorized headwear photos, got {len(final_training)}.")
    final_features = np.stack([features_by_hash[row["sha256"]] for row in final_training])
    labels = np.array([1.0 if row["label"] == "PASS" else 0.0 for row in final_training])
    weights, bias, iterations = TRAIN.fit_logistic(final_features, labels, regularization=L2)

    model = {
        "modelVersion": "headwear-outcome-linear-v1", "researchOnly": True,
        "featureModel": "mobilenetv3-small-imagenet1k-v1-features-onnx-v1",
        "featureDimension": 576, "personModel": "yolov8n-coco-person-v8.3.0",
        "cropPolicy": "person detector box x=30%-70%, y=-3.5%-21.5% of person height",
        "classifier": {"positiveClass": "PASS", "weights": [round(float(value), 10) for value in weights], "bias": round(bias, 10)},
        "decisionThresholds": {**thresholds, "calibration": validation["method"], "zeroFalsePassOnGroupedValidation": True},
    }
    OUTPUT_DIR.mkdir(parents=True)
    RUNTIME_MODEL.write_text(json.dumps(model, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    counts = {label.lower(): sum(row["label"] == label for row in final_training) for label in ("PASS", "NG")}
    report = {
        "schemaVersion": "headwear-outcome-research-v1", "researchOnly": True,
        "rulePolicy": {"cleanroomHeadwearRequired": True, "ordinaryHat": "NG", "sideburnsOnlyAllowed": True, "otherVisibleHair": "NG"},
        "training": {"sampleCount": len(final_training), **counts, "l2Regularization": L2, "sourceGroups": sorted({row["sourceGroup"] for row in final_training})},
        "groupedValidation": validation,
        "labelConflicts": [{**item, **({"resolution": "user chose earlier confirmed NG for whole-photo outcome; detailed components remain uncertain"} if item.get("caseId") == UNCERTAIN_NG_CASE_ID else {})} for item in label_conflicts],
        "model": {"runtimeModel": str(RUNTIME_MODEL), "modelSha256": TRAIN.digest(RUNTIME_MODEL), "featureModelSha256": TRAIN.digest(TRAIN.FEATURE_MODEL), "personModelSha256": TRAIN.digest(TRAIN.PERSON_MODEL), "iterations": iterations, "decisionThresholds": model["decisionThresholds"], "trainingCropDiagnostics": [item[1] for item in train_embeddings], "knownCaseCropDiagnostics": [item[1] for item in test_embeddings]},
        "limitations": ["The 38 HYTECH references have unknown person identities; grouped validation holds out Test1021 person groups while retaining those references in training.", "Grouped validation thresholds were selected on the same 30 reviewed Test1021 photos and are not an independent final test.", "The model abstains between its NG and PASS thresholds; two PASS cases in grouped validation were conservatively predicted NG."],
        "dataset": {"training": final_training, "regressionCases": regression},
    }
    report_path = OUTPUT_DIR / "headwear-outcome-research-v1.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    summary = [
        "# Headwear outcome model v1", "",
        f"- Trained on all {len(final_training)} photos: {counts['pass']} PASS / {counts['ng']} NG.",
        f"- Person-group validation: {validation['correct']}/{validation['sampleCount']} correct; {validation['coveredCount']} decided, {validation['unknownCount']} UNKNOWN.",
        f"- Validation produced {validation['falsePassCount']} false PASS and {validation['falseNgCount']} false NG.",
        f"- PASS threshold: {thresholds['passMin']:.2f}; NG threshold: {thresholds['ngMax']:.2f}.",
        "- The thresholds were selected from this small validation set; this is not independent accuracy.",
        "",
        "Runtime weights are packaged in `public/models/headwear-outcome-linear-v1.json`. The classifier learns whole-photo PASS/NG from the user's rule-derived labels and uses a reject band for ambiguous scores.",
    ]
    (OUTPUT_DIR / "README.md").write_text("\n".join(summary) + "\n", encoding="utf-8")
    print(json.dumps({"report": str(report_path), "runtimeModel": str(RUNTIME_MODEL), "training": report["training"], "groupedValidation": {key: validation[key] for key in ("personGroupCount", "sampleCount", "correct", "coveredCount", "unknownCount", "falsePassCount", "falseNgCount", "passThreshold", "ngThreshold", "confusionMatrix")}}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
