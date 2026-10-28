#!/usr/bin/env python3
"""Train a research-only headwear classifier from authorized local samples."""

import csv
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from scipy.optimize import minimize


ROOT = Path(__file__).resolve().parents[2]
DESKTOP = Path.home() / "Desktop"
SAMPLE_INDEX = DESKTOP / "samples-index.json"
KNOWN_CASES = DESKTOP / "Test1021-headwear-review-20261027/headwear-wear-evidence-v1.json"
HEADWEAR_REVIEW = ROOT / "docs/wear-evidence-review-v1.csv"
FEATURE_MODEL = ROOT / "public/models/mobilenetv3-small-imagenet1k-v1-features.onnx"
PERSON_MODEL = ROOT / "public/models/person.onnx"
OUTPUT_DIR = DESKTOP / "cleanroom-training/headwear-poc-v5"
RUNTIME_MODEL = ROOT / "public/models/headwear-evidence-linear-v1.json"
IMAGE_SIZE = 224
PATCH_SIZE = 128
PERSON_INPUT_SIZE = 320
MEANS = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STDS = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def confirmed_label(sample):
    review = sample.get("humanReview") or {}
    hood = review.get("basicEquipment", {}).get("hood")
    tags = review.get("wearCorrectness", {}).get("hood", [])
    if review.get("status") not in ("ACCEPTED", "MODIFIED"):
        raise ValueError(f"Human headwear review is missing: {sample.get('relativePath')}")
    if hood == "UNABLE_TO_CONFIRM" or "UNABLE_TO_CONFIRM" in tags:
        raise ValueError(f"Headwear label is uncertain: {sample.get('relativePath')}")
    if hood not in ("PRESENT", "ABSENT"):
        raise ValueError(f"Headwear presence is missing: {sample.get('relativePath')}")
    return "NG" if hood != "PRESENT" or any(tag in tags for tag in ("UNAPPROVED_HEADWEAR_TYPE", "HAIR_EXPOSED")) else "PASS"


def load_known_cases():
    if KNOWN_CASES.is_file():
        return json.loads(KNOWN_CASES.read_text(encoding="utf-8"))
    previous_report = DESKTOP / "cleanroom-training/headwear-poc-v3/headwear-research-v3.json"
    if not previous_report.is_file():
        raise FileNotFoundError(f"Known-case source and previous report are missing: {KNOWN_CASES}")
    previous = json.loads(previous_report.read_text(encoding="utf-8"))
    samples = previous.get("dataset", {}).get("knownCaseRegression", [])
    if len(samples) != 6:
        raise ValueError("Previous research report does not contain the six known cases.")
    return {"samples": [{
        "caseId": row["sampleId"], "sha256": row["sha256"], "sourcePath": row["sourcePath"],
        "label": "CONFIRMED_" + row["previousConfirmedLabel"], "trainingUsePermission": "USER_AUTHORIZED",
    } for row in samples]}


def headwear_rule(headwear_type, hair_exposure):
    if headwear_type in ("ORDINARY_HAT", "NONE") or hair_exposure == "OTHER_HAIR":
        return "NG"
    if headwear_type == "CLEANROOM_HEADWEAR" and hair_exposure in ("NONE", "SIDEBURNS_ONLY"):
        return "PASS"
    return "UNKNOWN"


def build_records():
    index = json.loads(SAMPLE_INDEX.read_text(encoding="utf-8"))
    cases = load_known_cases()
    case_hashes = {sample["sha256"] for sample in cases["samples"]}
    training = []
    label_conflicts = []
    for sample in index["samples"]:
        if sample.get("equipmentCategory") not in ("hat", "clothes"):
            continue
        if sample.get("trainingUseRights") != "ALLOWED":
            raise ValueError(f"Training permission missing: {sample.get('relativePath')}")
        image_path = (DESKTOP / sample["relativePath"]).resolve()
        if not image_path.is_relative_to(DESKTOP.resolve()) or not image_path.is_file():
            raise ValueError(f"Image path is missing or outside Desktop: {sample.get('relativePath')}")
        if digest(image_path) != sample["sha256"]:
            raise ValueError(f"Image SHA mismatch: {sample.get('relativePath')}")
        review = sample["humanReview"]
        tags = review.get("wearCorrectness", {}).get("hood", [])
        headwear_type = "ORDINARY_HAT" if "UNAPPROVED_HEADWEAR_TYPE" in tags else "CLEANROOM_HEADWEAR"
        hair_exposure = "OTHER_HAIR" if "HAIR_EXPOSED" in tags else "NONE"
        training.append({
            "sampleId": sample["sampleId"],
            "sha256": sample["sha256"],
            "relativePath": sample["relativePath"],
            "label": confirmed_label(sample),
            "headwearType": headwear_type,
            "hairExposure": hair_exposure,
            "labelEvidence": "USER_ACCEPTED_DUAL_LAYER_REVIEW",
            "sourceGroup": sample["source"]["sourceGroup"],
            "split": "research_train",
        })

    if len(training) != 38 or {row["label"] for row in training} != {"PASS", "NG"}:
        raise ValueError(f"Expected 38 labeled hat/clothes samples with both classes, got {len(training)}")
    if {row["sourceGroup"] for row in training} != {"HYTECH-reference-set"}:
        raise ValueError("Training source grouping changed; review splits before training.")

    existing_hashes = {row["sha256"] for row in training}
    with HEADWEAR_REVIEW.open(encoding="utf-8-sig", newline="") as source:
        annotations = list(csv.DictReader(source))
    annotation_by_hash = {row["sha256"]: row for row in annotations}
    for annotation in annotations:
        if annotation.get("headwearEvidenceReviewStatus") != "REVIEWED":
            continue
        rule_label = headwear_rule(annotation.get("headwearType_manual"), annotation.get("hairExposure_manual"))
        if rule_label != annotation.get("headwear_manual"):
            label_conflicts.append({"relativePath": annotation["relativePath"], "savedLabel": annotation.get("headwear_manual"), "ruleLabel": rule_label})
    for sample in cases["samples"]:
        annotation = annotation_by_hash.get(sample["sha256"])
        if annotation and annotation.get("headwearEvidenceReviewStatus") == "REVIEWED":
            rule_label = headwear_rule(annotation.get("headwearType_manual"), annotation.get("hairExposure_manual"))
            expected = "NG" if sample["label"] == "CONFIRMED_NG" else "PASS"
            if rule_label != expected:
                label_conflicts.append({"caseId": sample.get("caseId"), "previousConfirmedLabel": expected, "latestRuleLabel": rule_label})

    for annotation in annotations:
        if annotation.get("headwearEvidenceReviewStatus") != "REVIEWED":
            continue
        if annotation["sha256"] in case_hashes:
            continue
        headwear_type = annotation.get("headwearType_manual")
        hair_exposure = annotation.get("hairExposure_manual")
        rule_label = headwear_rule(headwear_type, hair_exposure)
        if rule_label not in ("PASS", "NG"):
            continue
        if annotation["sha256"] in existing_hashes:
            raise ValueError(f"A Test1021 sample is already in the research training set: {annotation['relativePath']}")
        relative_path = Path(annotation["relativePath"])
        if len(relative_path.parts) != 3 or relative_path.parts[:2] not in (("Test1021", "OK"), ("Test1021", "NG")):
            raise ValueError(f"Unexpected Test1021 review path: {annotation['relativePath']}")
        image_path = (DESKTOP / relative_path).resolve()
        if not image_path.is_relative_to(DESKTOP.resolve()) or not image_path.is_file():
            raise ValueError(f"Reviewed image is missing or outside Desktop: {annotation['relativePath']}")
        if digest(image_path) != annotation["sha256"]:
            raise ValueError(f"Reviewed image SHA mismatch: {annotation['relativePath']}")
        training.append({
            "sampleId": annotation["sha256"],
            "sha256": annotation["sha256"],
            "relativePath": annotation["relativePath"],
            "label": rule_label,
            "headwearType": headwear_type,
            "hairExposure": hair_exposure,
            "labelEvidence": "USER_CONFIRMED_HEADWEAR_EVIDENCE_RULE",
            "sourceGroup": f"Test1021/{relative_path.parts[1]}",
            "split": "research_train",
        })
        existing_hashes.add(annotation["sha256"])

    regression = []
    for sample in cases["samples"]:
        if sample.get("trainingUsePermission") != "USER_AUTHORIZED":
            raise ValueError(f"Known-case permission missing: {sample.get('caseId')}")
        image_path = Path(sample["sourcePath"]).resolve()
        if not image_path.is_file() or digest(image_path) != sample["sha256"]:
            raise ValueError(f"Known-case image is missing or SHA mismatched: {sample.get('caseId')}")
        annotation = annotation_by_hash.get(sample["sha256"])
        headwear_type = annotation.get("headwearType_manual") if annotation else "UNCERTAIN"
        hair_exposure = annotation.get("hairExposure_manual") if annotation else "UNCERTAIN"
        label = headwear_rule(headwear_type, hair_exposure) if annotation else sample["label"].removeprefix("CONFIRMED_")
        regression.append({
            "sampleId": sample["caseId"],
            "sha256": sample["sha256"],
            "sourcePath": str(image_path),
            "label": label,
            "previousConfirmedLabel": sample["label"].removeprefix("CONFIRMED_"),
            "headwearType": headwear_type,
            "hairExposure": hair_exposure,
            "labelEvidence": "LATEST_USER_CONFIRMED_EVIDENCE_RULE" if annotation else "USER_CONFIRMED",
            "sourceGroup": "Test1021-known-case-regression",
            "split": "known_case_regression",
        })
    if {row["sha256"] for row in training} & {row["sha256"] for row in regression}:
        raise ValueError("A sample appears in both training and regression sets.")
    return training, regression, label_conflicts


def detect_person_box(session, image):
    width, height = image.size
    scale = min(PERSON_INPUT_SIZE / width, PERSON_INPUT_SIZE / height)
    resized_width, resized_height = round(width * scale), round(height * scale)
    resized = image.resize((resized_width, resized_height), Image.Resampling.BILINEAR)
    pad_left, pad_top = (PERSON_INPUT_SIZE - resized_width) // 2, (PERSON_INPUT_SIZE - resized_height) // 2
    canvas = Image.new("RGB", (PERSON_INPUT_SIZE, PERSON_INPUT_SIZE), (114, 114, 114))
    canvas.paste(resized, (pad_left, pad_top))
    pixels = np.asarray(canvas, dtype=np.float32) / 255.0
    tensor = pixels.transpose(2, 0, 1)[None, ...].astype(np.float32)
    output = session.run(None, {session.get_inputs()[0].name: tensor})[0]
    if output.shape != (1, 84, 2100):
        raise ValueError(f"Unexpected person detector output shape: {output.shape}")
    candidates = []
    for index in range(output.shape[2]):
        confidence = float(output[0, 4, index])
        if not math.isfinite(confidence) or confidence < 0.25:
            continue
        cx, cy, box_width, box_height = (float(output[0, channel, index]) for channel in range(4))
        left = max(0, (cx - box_width / 2 - pad_left) / scale)
        top = max(0, (cy - box_height / 2 - pad_top) / scale)
        right = min(width, (cx + box_width / 2 - pad_left) / scale)
        bottom = min(height, (cy + box_height / 2 - pad_top) / scale)
        if right > left and bottom > top:
            candidates.append((confidence, left, top, right, bottom))
    candidates.sort(reverse=True)
    kept = []
    for candidate in candidates:
        _, left, top, right, bottom = candidate
        area = (right - left) * (bottom - top)
        overlaps = False
        for _, other_left, other_top, other_right, other_bottom in kept:
            intersection = max(0, min(right, other_right) - max(left, other_left)) * max(0, min(bottom, other_bottom) - max(top, other_top))
            other_area = (other_right - other_left) * (other_bottom - other_top)
            if intersection / max(1, area + other_area - intersection) > 0.45:
                overlaps = True
                break
        if not overlaps:
            kept.append(candidate)
    if not kept:
        return None
    confidence, left, top, right, bottom = kept[0]
    return {"confidence": confidence, "box": [left, top, right, bottom], "personCount": len(kept)}


def embedding(session, person_session, path):
    image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    width, height = image.size
    detection = detect_person_box(person_session, image)
    if not detection:
        raise ValueError(f"Person localization failed for head crop: {path}")
    left, person_top, right, person_bottom = detection["box"]
    person_height = person_bottom - person_top
    person_width = right - left
    crop_box = (
        round(max(0, left + person_width * 0.30)),
        round(max(0, person_top - person_height * 0.035)),
        round(min(width, left + person_width * 0.70)),
        round(min(height, person_top + person_height * 0.215)),
    )
    if crop_box[2] <= crop_box[0] or crop_box[3] <= crop_box[1]:
        raise ValueError(f"Invalid person-based head crop for {path}: {crop_box}")
    crop = image.crop(crop_box)
    scale = min(PATCH_SIZE / crop.width, PATCH_SIZE / crop.height)
    resized = crop.resize((max(1, round(crop.width * scale)), max(1, round(crop.height * scale))), Image.Resampling.BILINEAR)
    canvas = Image.new("RGB", (PATCH_SIZE, PATCH_SIZE), (127, 127, 127))
    canvas.paste(resized, ((PATCH_SIZE - resized.width) // 2, (PATCH_SIZE - resized.height) // 2))
    pixels = np.asarray(canvas.resize((IMAGE_SIZE, IMAGE_SIZE), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    tensor = ((pixels - MEANS) / STDS).transpose(2, 0, 1)[None, ...].astype(np.float32)
    output = session.run(["features"], {session.get_inputs()[0].name: tensor})[0][0]
    norm = float(np.linalg.norm(output))
    if output.shape != (576,) or not math.isfinite(norm) or norm <= 1e-12:
        raise ValueError(f"Invalid MobileNet feature vector from {path}")
    return output / norm, {"personConfidence": round(detection["confidence"], 6), "personCount": detection["personCount"], "cropBox": crop_box, "sourceSize": [width, height]}


def fit_logistic(features, labels, regularization=0.1):
    count, dimension = features.shape
    weights_by_class = np.where(labels == 1, count / (2 * labels.sum()), count / (2 * (count - labels.sum())))

    def objective(parameters):
        weights, bias = parameters[:dimension], parameters[dimension]
        logits = features @ weights + bias
        probabilities = 1 / (1 + np.exp(-np.clip(logits, -40, 40)))
        loss = np.sum(weights_by_class * (np.logaddexp(0, logits) - labels * logits)) / count + regularization * np.dot(weights, weights) / 2
        residual = weights_by_class * (probabilities - labels) / count
        return float(loss), np.concatenate((features.T @ residual + regularization * weights, [residual.sum()]))

    result = minimize(objective, np.zeros(dimension + 1), jac=True, method="L-BFGS-B", options={"maxiter": 1000, "ftol": 1e-12})
    if not result.success:
        raise RuntimeError(f"Research classifier did not converge: {result.message}")
    return result.x[:dimension], float(result.x[dimension]), int(result.nit)


def evaluate_hybrid(features, rows, type_model, hair_model):
    def probability(model):
        weights, bias = model
        logits = features @ weights + bias
        return 1 / (1 + np.exp(-np.clip(logits, -40, 40)))
    cleanroom_probability = probability(type_model)
    allowed_hair_probability = probability(hair_model)
    predictions = []
    for type_p, hair_p in zip(cleanroom_probability, allowed_hair_probability):
        type_state = "CLEANROOM_HEADWEAR" if type_p >= 0.65 else "ORDINARY_HAT" if type_p <= 0.35 else "UNCERTAIN"
        hair_state = "NONE_OR_SIDEBURNS" if hair_p >= 0.65 else "OTHER_HAIR" if hair_p <= 0.35 else "UNCERTAIN"
        predictions.append(headwear_rule(type_state, hair_state))
    matrix = {truth: {guess: 0 for guess in ("PASS", "NG", "UNKNOWN")} for truth in ("PASS", "NG", "UNKNOWN")}
    details = []
    for row, type_p, hair_p, prediction in zip(rows, cleanroom_probability, allowed_hair_probability, predictions):
        truth = row["label"]
        matrix[truth][prediction] += 1
        details.append({"sampleId": row["sampleId"], "label": truth, "predicted": prediction, "cleanroomHeadwearProbability": round(float(type_p), 6), "allowedHairProbability": round(float(hair_p), 6), "sha256": row["sha256"]})
    correct = sum(matrix[key][key] for key in matrix)
    covered = sum(matrix[key]["PASS"] + matrix[key]["NG"] for key in matrix)
    return {"confidenceThreshold": 0.65, "rejectThreshold": 0.35, "thresholdCalibrated": False, "confusionMatrix": matrix, "correct": correct, "coveredCount": covered, "unknownCount": len(rows) - covered, "sampleCount": len(rows), "results": details}


def main():
    if OUTPUT_DIR.exists():
        raise FileExistsError(f"Refusing to overwrite research artifacts: {OUTPUT_DIR}")
    if RUNTIME_MODEL.exists():
        raise FileExistsError(f"Refusing to overwrite runtime model: {RUNTIME_MODEL}")
    training, regression, label_conflicts = build_records()
    session = ort.InferenceSession(str(FEATURE_MODEL), providers=["CPUExecutionProvider"])
    person_session = ort.InferenceSession(str(PERSON_MODEL), providers=["CPUExecutionProvider"])
    train_embeddings = [embedding(session, person_session, DESKTOP / row["relativePath"]) for row in training]
    train_features = np.stack([result[0] for result in train_embeddings])
    if len(regression) != 6 or {row["sha256"] for row in training} & {row["sha256"] for row in regression}:
        raise ValueError("Expected six distinct known-case regression images, separate from training.")
    test_embeddings = [embedding(session, person_session, Path(row["sourcePath"])) for row in regression]
    test_features = np.stack([result[0] for result in test_embeddings])
    type_labels = np.array([1.0 if row["headwearType"] == "CLEANROOM_HEADWEAR" else 0.0 for row in training])
    hair_labels = np.array([1.0 if row["hairExposure"] in ("NONE", "SIDEBURNS_ONLY") else 0.0 for row in training])
    if set(type_labels) != {0.0, 1.0} or set(hair_labels) != {0.0, 1.0}:
        raise ValueError("Both approved and rejected examples are required for each evidence classifier.")
    type_weights, type_bias, type_iterations = fit_logistic(train_features, type_labels)
    hair_weights, hair_bias, hair_iterations = fit_logistic(train_features, hair_labels)
    final_training = training + [{**row, "relativePath": str(Path(row["sourcePath"]).resolve().relative_to(DESKTOP.resolve())), "sourceGroup": "Test1021-known-case-final-training", "split": "final_train"} for row in regression if row["label"] in ("PASS", "NG")]
    features_by_hash = {row["sha256"]: vector for row, (vector, _) in zip(training, train_embeddings)}
    features_by_hash.update({row["sha256"]: vector for row, (vector, _) in zip(regression, test_embeddings)})
    final_features = np.stack([features_by_hash[row["sha256"]] for row in final_training])
    final_type_labels = np.array([1.0 if row["headwearType"] == "CLEANROOM_HEADWEAR" else 0.0 for row in final_training])
    final_hair_labels = np.array([1.0 if row["hairExposure"] in ("NONE", "SIDEBURNS_ONLY") else 0.0 for row in final_training])
    final_type_weights, final_type_bias, final_type_iterations = fit_logistic(final_features, final_type_labels)
    final_hair_weights, final_hair_bias, final_hair_iterations = fit_logistic(final_features, final_hair_labels)
    runtime_model = {
        "modelVersion": "headwear-evidence-linear-v1",
        "researchOnly": True,
        "featureModel": "mobilenetv3-small-imagenet1k-v1-features-onnx-v1",
        "featureDimension": 576,
        "personModel": "yolov8n-coco-person-v8.3.0",
        "cropPolicy": "person detector box x=30%-70%, y=-3.5%-21.5% of person height",
        "decisionThresholds": {"confident": 0.65, "reject": 0.35, "calibrated": False},
        "classifiers": {
            "headwearType": {"positiveClass": "CLEANROOM_HEADWEAR", "weights": [round(float(value), 10) for value in final_type_weights], "bias": round(final_type_bias, 10)},
            "hairExposure": {"positiveClass": "NONE_OR_SIDEBURNS", "weights": [round(float(value), 10) for value in final_hair_weights], "bias": round(final_hair_bias, 10)},
        },
    }
    RUNTIME_MODEL.write_text(json.dumps(runtime_model, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    report = {
        "schemaVersion": "headwear-research-v5",
        "researchOnly": True,
        "productionIntegration": False,
        "labelPolicy": {"ordinaryCap": "NG", "sideburnOnly": "allowed", "otherVisibleHair": "NG"},
        "training": {"sampleCount": len(training), "finalModelSampleCount": len(final_training), "finalRulePass": sum(row["label"] == "PASS" for row in final_training), "finalRuleNg": sum(row["label"] == "NG" for row in final_training), "sourceGroups": sorted({row["sourceGroup"] for row in final_training}), "cleanroomHeadwear": int(final_type_labels.sum()), "ordinaryHeadwear": int(len(final_type_labels) - final_type_labels.sum()), "allowedHair": int(final_hair_labels.sum()), "otherHair": int(len(final_hair_labels) - final_hair_labels.sum()), "labelSource": "38 user-accepted detailed reviews plus all confirmed Test1021 evidence labels; one uncertain case excluded"},
        "labelConflicts": label_conflicts,
        "knownCaseRegression": {"sourceGroup": "Test1021-known-case-regression", "personGroups": "UNKNOWN", "captureSession": "UNKNOWN", "blindTest": False, **evaluate_hybrid(test_features, regression, (type_weights, type_bias), (hair_weights, hair_bias))},
        "model": {"featureModel": "mobilenetv3-small-imagenet1k-v1-features.onnx", "featureModelSha256": digest(FEATURE_MODEL), "personModel": "yolov8n-coco-person-v8.3.0", "personModelSha256": digest(PERSON_MODEL), "featureDimension": 576, "cropPolicy": "person detector box x=30%-70%, y=-3.5%-21.5% of person height; research-only", "trainingCropDiagnostics": [result[1] for result in train_embeddings], "regressionCropDiagnostics": [result[1] for result in test_embeddings], "classifiers": {"headwearType": {"kind": "L2 logistic regression", "iterations": final_type_iterations, "weights": runtime_model["classifiers"]["headwearType"]["weights"], "bias": runtime_model["classifiers"]["headwearType"]["bias"]}, "hairExposure": {"kind": "L2 logistic regression", "iterations": final_hair_iterations, "weights": runtime_model["classifiers"]["hairExposure"]["weights"], "bias": runtime_model["classifiers"]["hairExposure"]["bias"]}}, "regularizationLambda": 0.1, "thresholds": runtime_model["decisionThresholds"], "thresholdCalibrated": False},
        "limitations": ["The 38 original training labels came from one HYTECH source group; Test1021 person/session groups are unknown.", "The six known images were first kept out of the 62-image experiment; all six were UNKNOWN at the calibrated reject band. The five with confirmed detailed evidence are included in the final runtime fit, so the final fit has no independent test.", "Three saved NG labels conflict with the user's detailed sideburn-only rule; old labels are preserved, rule-derived evidence labels are used for training.", "One known regression image's latest evidence is uncertain and conflicts with its prior confirmed NG label.", "Hair-exposure positives are few and decision thresholds are uncalibrated; deployment safely returns UNKNOWN unless both heads provide strong evidence."],
        "dataset": {"training": final_training, "knownCaseRegression": regression},
    }
    OUTPUT_DIR.mkdir(parents=True)
    (OUTPUT_DIR / "headwear-research-v5.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    regression_result = report["knownCaseRegression"]
    scored = regression_result["results"]
    summary = [
        "# Headwear research v5",
        "",
        f"- Final model training: {len(final_training)} labeled images; {report['training']['finalRulePass']} rule-derived PASS / {report['training']['finalRuleNg']} NG.",
        f"- User-evidence known-case regression: {regression_result['unknownCount']} / {regression_result['sampleCount']} UNKNOWN; {regression_result['coveredCount']} / {regression_result['sampleCount']} received a PASS or NG decision.",
        f"- Rule-derived known-case labels: {', '.join(row['label'] for row in regression)}.",
        f"- Label conflicts: {len(label_conflicts)}; see JSON for details.",
        "- The 62-image model returned UNKNOWN on all six known cases; the final packaged model uses five of those with confirmed evidence and is not independently validated.",
        "",
        "This is a small research model, not validated production accuracy: person/capture groups are unknown and thresholds are uncalibrated. The existing person detector localizes the head crop; MobileNet features feed separate headwear-type and hair-exposure classifiers, then the user-approved deterministic rule combines evidence. Runtime weights are in public/models/headwear-evidence-linear-v1.json. Per-sample labels, probabilities, and crop coordinates are in `headwear-research-v5.json`.",
    ]
    (OUTPUT_DIR / "README.md").write_text("\n".join(summary) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(OUTPUT_DIR / 'headwear-research-v5.json'), "runtimeModel": str(RUNTIME_MODEL), "training": report["training"], "knownCaseRegression": report["knownCaseRegression"]["confusionMatrix"], "correct": report["knownCaseRegression"]["correct"], "of": report["knownCaseRegression"]["sampleCount"], "researchOnly": True}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
