#!/usr/bin/env python3
"""Package local glove, bare-hand, and sleeve-hidden reference embeddings."""

import hashlib
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps


ROOT = Path(__file__).resolve().parents[2]
DESKTOP = Path.home() / "Desktop"
DATA = DESKTOP / "Gloves"
MODEL_VERSION = "glove-hand-prototypes-v12"
OUTPUT_DIR = DESKTOP / "cleanroom-training/glove-prototype-v12"
RUNTIME_MODEL = ROOT / f"public/models/{MODEL_VERSION}.json"
PPE_MODEL = ROOT / "public/models/ppe-six.onnx"
PERSON_MODEL = ROOT / "public/models/person.onnx"
FEATURE_MODEL = ROOT / "public/models/mobilenetv3-small-imagenet1k-v1-features.onnx"
TEST_DATA = DESKTOP / "Test1021"
TEST_LABELS = Path(__file__).with_name("test1021-hand-labels.json")
# shortcut: this added user photo is a local chat attachment; restore/replace it before reproducing v11 on another machine.
SUPPLEMENTAL_SLEEVE_IMAGE = Path(r"C:\Users\user\AppData\Local\Temp\codex-clipboard-ad9e98fc-d6a1-48cc-b268-4a39723b748b.jpg")
POSITIVE_FILES = ["glove-01.jpg", "glove-02.jpg", "glove-03.jpg", "glove-04.jpg", "glove-06.jpg", "glove-07.jpg", "glove-08.jpg", "glove-09.png", "glove-10.jpg", "glove-12.jpg", "glove-14.jpg", "glove-17.jpg", "glove-18.jpg"]
# The user named these two photos as NG; boxes isolate each photographed hand.
NEGATIVE_CROPS = {
    "ng.jpg": [("BARE", (1030, 1130, 1165, 1285)), ("BARE", (1440, 1130, 1570, 1285))],
    "ng2.jpg": [("SLEEVE_HIDDEN", (1140, 1220, 1275, 1390)), ("SLEEVE_HIDDEN", (1535, 1220, 1670, 1390))],
}
MEANS = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STDS = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def detect_gloves(session, image):
    width, height = image.size
    scale = min(640 / width, 640 / height)
    resized_width, resized_height = round(width * scale), round(height * scale)
    pad_left, pad_top = (640 - resized_width) // 2, (640 - resized_height) // 2
    canvas = Image.new("RGB", (640, 640), (114, 114, 114))
    canvas.paste(image.resize((resized_width, resized_height), Image.Resampling.BILINEAR), (pad_left, pad_top))
    tensor = np.asarray(canvas, dtype=np.float32).transpose(2, 0, 1)[None] / 255.0
    output = session.run(None, {session.get_inputs()[0].name: tensor})[0][0]
    candidates = []
    for index in range(output.shape[1]):
        confidence = float(output[4, index])
        if confidence < 0.25:
            continue
        cx, cy, box_width, box_height = map(float, output[:4, index])
        box = (
            max(0, (cx - box_width / 2 - pad_left) / scale),
            max(0, (cy - box_height / 2 - pad_top) / scale),
            min(width, (cx + box_width / 2 - pad_left) / scale),
            min(height, (cy + box_height / 2 - pad_top) / scale),
        )
        if box[2] > box[0] and box[3] > box[1]:
            candidates.append((confidence, *box))
    candidates.sort(reverse=True)
    kept = []
    for candidate in candidates:
        _, x1, y1, x2, y2 = candidate
        area = (x2 - x1) * (y2 - y1)
        overlaps = False
        for _, a, b, c, d in kept:
            intersection = max(0, min(x2, c) - max(x1, a)) * max(0, min(y2, d) - max(y1, b))
            union = area + (c - a) * (d - b) - intersection
            if union and intersection / union > 0.45:
                overlaps = True
                break
        if not overlaps:
            kept.append(candidate)
    return kept


def detect_person_boxes(session, image):
    width, height = image.size
    scale = min(320 / width, 320 / height)
    resized_width, resized_height = round(width * scale), round(height * scale)
    pad_left, pad_top = (320 - resized_width) // 2, (320 - resized_height) // 2
    canvas = Image.new("RGB", (320, 320), (114, 114, 114))
    canvas.paste(image.resize((resized_width, resized_height), Image.Resampling.BILINEAR), (pad_left, pad_top))
    tensor = np.asarray(canvas, dtype=np.float32).transpose(2, 0, 1)[None] / 255.0
    output = session.run(None, {session.get_inputs()[0].name: tensor})[0][0]
    candidates = []
    for index in range(output.shape[1]):
        confidence = float(output[4, index])
        if confidence < 0.5:
            continue
        cx, cy, box_width, box_height = map(float, output[:4, index])
        box = (
            max(0, (cx - box_width / 2 - pad_left) / scale),
            max(0, (cy - box_height / 2 - pad_top) / scale),
            min(width, (cx + box_width / 2 - pad_left) / scale),
            min(height, (cy + box_height / 2 - pad_top) / scale),
        )
        if box[2] > box[0] and box[3] > box[1]:
            candidates.append((confidence, *box))
    candidates.sort(reverse=True)
    kept = []
    for candidate in candidates:
        _, x1, y1, x2, y2 = candidate
        area = (x2 - x1) * (y2 - y1)
        if any(
            (lambda overlap, union: union and overlap / union > 0.45)(
                max(0, min(x2, c) - max(x1, a)) * max(0, min(y2, d) - max(y1, b)),
                area + (c - a) * (d - b) - max(0, min(x2, c) - max(x1, a)) * max(0, min(y2, d) - max(y1, b)),
            )
            for _, a, b, c, d in kept
        ):
            continue
        kept.append(candidate)
    return kept


def crop_person_hands(image, person_box):
    _, x1, y1, x2, y2 = person_box
    person_width, person_height = x2 - x1, y2 - y1
    center_x = (x1 + x2) / 2
    center_y = y1 + person_height * 0.61
    crop_width = max(120, person_width * 0.34)
    crop_height = max(150, person_height * 0.24)
    crops = []
    for side, direction in (("image_left", -1), ("image_right", 1)):
        hand_x = center_x + direction * person_width * 0.33
        box = (
            max(0, round(hand_x - crop_width / 2)),
            max(0, round(center_y - crop_height / 2)),
            min(image.width, round(hand_x + crop_width / 2)),
            min(image.height, round(center_y + crop_height / 2)),
        )
        crop = image.crop(box)
        if crop.width >= 80 and crop.height >= 100:
            crops.append((side, crop, box))
    return crops


def nearest_prototype(classifier, embedding):
    gallery = classifier
    ranked = sorted(
        ((float(np.dot(embedding, row["embedding"])), row["label"]) for row in gallery),
        reverse=True,
    )[:3]
    weights = {}
    maximum = ranked[0][0]
    for similarity, label in ranked:
        weights[label] = weights.get(label, 0) + np.exp((similarity - maximum) / 0.08)
    label, weight = max(weights.items(), key=lambda entry: entry[1])
    vote = float(weight / sum(weights.values()))
    class_scores = {name: max((score for score, row_label in ranked if row_label == name), default=-1.0)
                    for name in ("GLOVED", "BARE", "SLEEVE_HIDDEN")}
    return label, ranked[0][0], vote, class_scores


def grouped_validation(classifier_rows, validation_rows):
    results = []
    for source_hash in sorted({row["sourceHash"] for row in validation_rows}):
        gallery = [row for row in classifier_rows if row["sourceHash"] != source_hash]
        held_out = [row for row in validation_rows if row["sourceHash"] == source_hash]
        for row in held_out:
            predictions = [nearest_prototype(gallery, row[key]) for key in ("embedding", "tightEmbedding")]
            sleeve = [p for p in predictions if p[0] == "SLEEVE_HIDDEN" and p[1] >= 0.777 and row["centerSkinRatio"] <= 0.12]
            gloved = [p for p in predictions if p[0] == "GLOVED" and p[1] >= 0.759 and p[2] >= 0.6]
            predicted, similarity, vote, class_scores = max(sleeve or gloved or predictions, key=lambda result: result[1] * result[2])
            results.append({
                "source": row["source"], "true": row["label"], "predicted": predicted,
                "similarity": round(similarity, 4), "vote": round(vote, 4),
                "centerSkinRatio": round(row["centerSkinRatio"], 4),
                "classSimilarities": {name: round(score, 4) for name, score in class_scores.items()},
            })
    safe_threshold = 0.83
    predicted_positive = [row for row in results if row["predicted"] == "GLOVED"
                          and row["similarity"] >= safe_threshold and row["vote"] >= 0.6]
    if not predicted_positive or any(row["true"] != "GLOVED" for row in predicted_positive):
        raise ValueError("Grouped holdout did not validate the 0.83/0.60 glove-PASS threshold.")
    sleeve_threshold = None
    found_safe_sleeve_threshold = False
    for threshold in sorted({row["similarity"] for row in results if row["predicted"] == "SLEEVE_HIDDEN"}, reverse=True):
        predicted_hidden = [row for row in results if row["predicted"] == "SLEEVE_HIDDEN" and row["similarity"] >= threshold]
        if predicted_hidden and all(row["true"] == "SLEEVE_HIDDEN" for row in predicted_hidden):
            sleeve_threshold = threshold
            found_safe_sleeve_threshold = True
        elif found_safe_sleeve_threshold:
            break
    return results, safe_threshold, sleeve_threshold


def crop_detection(image, detection):
    confidence, x1, y1, x2, y2 = detection
    pad_x, pad_y = (x2 - x1) * 0.25, (y2 - y1) * 0.25
    box = (max(0, round(x1 - pad_x)), max(0, round(y1 - pad_y)),
           min(image.width, round(x2 + pad_x)), min(image.height, round(y2 + pad_y)))
    return image.crop(box), confidence, box


def embed(session, image):
    scale = min(224 / image.width, 224 / image.height)
    width, height = max(1, round(image.width * scale)), max(1, round(image.height * scale))
    resized = image.resize((width, height), Image.Resampling.BILINEAR)
    canvas = Image.new("RGB", (224, 224), (127, 127, 127))
    canvas.paste(resized, ((224 - width) // 2, (224 - height) // 2))
    pixels = np.asarray(canvas, dtype=np.float32) / 255.0
    tensor = ((pixels - MEANS) / STDS).transpose(2, 0, 1)[None].astype(np.float32)
    vector = session.run(["features"], {session.get_inputs()[0].name: tensor})[0][0]
    norm = np.linalg.norm(vector)
    return vector / max(float(norm), 1e-12)


def center_skin_ratio(image):
    center = image.crop((int(image.width * 0.2), int(image.height * 0.2),
                         max(int(image.width * 0.8), 1), max(int(image.height * 0.8), 1)))
    pixels = np.asarray(center, dtype=np.float32)
    red, green, blue = pixels[:, :, 0] / 255, pixels[:, :, 1] / 255, pixels[:, :, 2] / 255
    cb = 128 - 43.53 * red - 84.42 * green + 127.95 * blue
    cr = 128 + 127.5 * red - 106.77 * green - 20.73 * blue
    skin = (cr >= 133) & (cr <= 180) & (cb >= 77) & (cb <= 135) & (pixels.mean(axis=2) > 35)
    return float(skin.mean())


def main():
    if not DATA.is_dir() or not all((DATA / name).is_file() for name in POSITIVE_FILES + list(NEGATIVE_CROPS)):
        raise FileNotFoundError("Authorized Desktop/Gloves samples are incomplete.")
    if not TEST_DATA.is_dir() or not TEST_LABELS.is_file() or not PERSON_MODEL.is_file():
        raise FileNotFoundError("Authorized Test1021 hand labels or the local person model are missing.")
    ppe = ort.InferenceSession(str(PPE_MODEL), providers=["CPUExecutionProvider"])
    people = ort.InferenceSession(str(PERSON_MODEL), providers=["CPUExecutionProvider"])
    features = ort.InferenceSession(str(FEATURE_MODEL), providers=["CPUExecutionProvider"])
    gallery_rows, source_groups, diagnostics, validation_rows = [], {}, {}, []
    for name in POSITIVE_FILES:
        path = DATA / name
        image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        detections = detect_gloves(ppe, image)
        if not detections:
            raise ValueError(f"Expected a glove box in the labeled wearing example: {name}")
        source_hash = digest(path)
        source_groups[source_hash] = name
        for index, detection in enumerate(detections):
            crop, confidence, box = crop_detection(image, detection)
            gallery_rows.append({"label": "GLOVED", "embedding": embed(features, crop).tolist(), "sourceHash": source_hash, "source": name})
            diagnostics.setdefault(name, []).append({"confidence": round(confidence, 4), "box": list(map(int, box))})
    for name, crops in NEGATIVE_CROPS.items():
        path = DATA / name
        image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        source_hash = digest(path)
        source_groups[source_hash] = name
        for label, box in crops:
            crop = image.crop(box)
            gallery_rows.append({"label": label, "embedding": embed(features, crop).tolist(), "sourceHash": source_hash, "source": name})
            diagnostics.setdefault(name, []).append({"label": label, "box": list(box)})

    labels = json.loads(TEST_LABELS.read_text(encoding="utf-8"))
    excluded = labels.get("excluded", {})
    for relative_name, hand_labels in labels["files"].items():
        path = TEST_DATA / relative_name
        if not path.is_file() or len(hand_labels) != 2 or any(label not in ("GLOVED", "BARE", "SLEEVE_HIDDEN", "UNKNOWN") for label in hand_labels):
            raise ValueError(f"Invalid authorized hand label entry: {relative_name}")
        image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        detections = detect_person_boxes(people, image)
        people_reviewed = [detection for detection in detections if detection[0] >= 0.5]
        if len(people_reviewed) != 1:
            raise ValueError(f"Expected one clear person for hand cropping in {relative_name}; found {len(people_reviewed)}.")
        person = max(people_reviewed, key=lambda box: (box[3] - box[1]) * (box[4] - box[2]))
        source_hash = digest(path)
        source_name = f"Test1021/{relative_name}"
        source_groups[source_hash] = source_name
        for (side, crop, box), label in zip(crop_person_hands(image, person), hand_labels):
            if label == "UNKNOWN":
                continue
            tight = crop.crop((int(crop.width * 0.143), int(crop.height * 0.25),
                               max(int(crop.width * 0.857), 1), max(int(crop.height * 0.75), 1)))
            row = {"label": label, "embedding": embed(features, crop).tolist(),
                   "tightEmbedding": embed(features, tight).tolist(), "centerSkinRatio": center_skin_ratio(tight),
                   "sourceHash": source_hash, "source": source_name, "side": side}
            gallery_rows.append(row)
            validation_rows.append(row)
            diagnostics.setdefault(source_name, []).append({"label": label, "side": side, "personConfidence": round(person[0], 4), "box": list(box)})

    if SUPPLEMENTAL_SLEEVE_IMAGE.is_file():
        image = ImageOps.exif_transpose(Image.open(SUPPLEMENTAL_SLEEVE_IMAGE)).convert("RGB")
        detections = [detection for detection in detect_person_boxes(people, image) if detection[0] >= 0.5]
        if len(detections) != 1:
            raise ValueError(f"Expected one clear person in the user-confirmed sleeve-hidden sample; found {len(detections)}.")
        person = max(detections, key=lambda item: (item[3] - item[1]) * (item[4] - item[2]))
        source_hash = digest(SUPPLEMENTAL_SLEEVE_IMAGE)
        source_name = "user-confirmed-sleeve-hidden-example"
        source_groups[source_hash] = source_name
        for side, crop, box in crop_person_hands(image, person):
            tight = crop.crop((int(crop.width * 0.143), int(crop.height * 0.25),
                               max(int(crop.width * 0.857), 1), max(int(crop.height * 0.75), 1)))
            row = {"label": "SLEEVE_HIDDEN", "embedding": embed(features, crop).tolist(),
                   "tightEmbedding": embed(features, tight).tolist(), "centerSkinRatio": center_skin_ratio(tight),
                   "sourceHash": source_hash, "source": source_name, "side": side}
            gallery_rows.append(row)
            validation_rows.append(row)
            diagnostics.setdefault(source_name, []).append({"label": "SLEEVE_HIDDEN", "side": side, "box": list(box)})

    counts = {label: sum(row["label"] == label for row in gallery_rows) for label in ("GLOVED", "BARE", "SLEEVE_HIDDEN")}
    if not all(counts.values()):
        raise ValueError(f"Prototype classes are incomplete: {counts}")
    cv_results, gloved_threshold, sleeve_threshold = grouped_validation(gallery_rows, validation_rows)
    cv_counts = {label: sum(row["true"] == label for row in cv_results) for label in counts}
    cv_correct = sum(row["true"] == row["predicted"] for row in cv_results)
    cv_summary = {
        "method": "leave_one_source_photo_out",
        "sampleCount": len(cv_results),
        "sourcePhotoCount": len({row["source"] for row in cv_results}),
        "classCounts": cv_counts,
        "accuracy": round(cv_correct / len(cv_results), 4) if cv_results else None,
        "glovedPassThresholdWithZeroFalsePass": gloved_threshold,
        "sleeveNgThresholdWithZeroFalseNg": sleeve_threshold,
        "results": cv_results,
    }
    gallery = [{"label": row["label"], "embedding": row["embedding"]} for row in gallery_rows]
    model = {
        "modelVersion": MODEL_VERSION, "researchOnly": True,
        "featureModel": "mobilenetv3-small-imagenet1k-v1-features-onnx-v1", "featureDimension": 576,
        "ppeModel": "ppe-six-yolov8n-a2c1a976", "ppeGloveClassId": 0,
        "classifier": {"method": "cosine_top_k_soft_vote", "k": 3, "temperature": 0.08, "gallery": gallery},
        "decisionPolicy": {
            "bareSkinRatioMin": 0.25, "sleeveSimilarityMin": sleeve_threshold,
            "glovedSimilarityMin": gloved_threshold, "glovedVoteMin": 0.60,
            "glovedMaxSkinRatio": 0.12, "mobileNetCanPassAlone": True,
            "mobileNetCanSupportPass": gloved_threshold is not None,
        },
        "training": {"prototypeCount": len(gallery), "classCounts": counts, "sourcePhotoCount": len(source_groups)},
        "limitations": [
            "Test1021 folder status is not treated as a per-hand label; only visually reviewed hand states are trained.",
            "Test1021 hand crops use person-box geometry and Codex visual labels; uncertain/group images are excluded.",
            "Grouped validation is small-data evidence, not an independent multi-person production benchmark.",
            "GLOVED prototypes may pass without a YOLO hand match only at similarity >= 0.83 and vote >= 0.60; this cutoff had zero false passes in grouped Test1021 holdout.",
        ],
    }
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    RUNTIME_MODEL.write_text(json.dumps(model, separators=(",", ":")) + "\n", encoding="utf-8")
    report = {"schemaVersion": "glove-hand-prototype-research-v2", "researchOnly": True,
              "training": model["training"], "sampleCropDiagnostics": diagnostics,
              "groupedValidation": cv_summary, "excludedImages": excluded,
              "authorizedFiles": sorted(source_groups.values()), "limitations": model["limitations"]}
    (OUTPUT_DIR / "glove-hand-prototype-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (OUTPUT_DIR / "README.md").write_text(
        f"# Glove hand prototype v12\n\n{len(gallery)} MobileNet feature prototypes: {counts['GLOVED']} gloved, {counts['BARE']} bare-hand, {counts['SLEEVE_HIDDEN']} sleeve-hidden.\n\n"
        f"Grouped holdout: {cv_summary['sampleCount']} hands from {cv_summary['sourcePhotoCount']} photos; accuracy {cv_summary['accuracy']}; glove PASS threshold {gloved_threshold}, sleeve NG threshold {sleeve_threshold}, vote >= 0.60, center skin <= 0.12.\n\n"
        "Research-only. The threshold is calibrated on this small grouped sample and needs independent validation.\n",
        encoding="utf-8",
    )
    print(json.dumps({"runtimeModel": str(RUNTIME_MODEL), "report": str(OUTPUT_DIR / "glove-hand-prototype-report.json"), "training": model["training"], "groupedValidation": {key: value for key, value in cv_summary.items() if key != "results"}, "excludedImages": excluded}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
