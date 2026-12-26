"""Fine-tune the seven-ROI detector with the two cap failures in production person-crop form.

Only ROI localization is trained. No PPE PASS/NG classifier is modified.
The original roi7-manual-v1 dataset and model are left untouched.
"""
from __future__ import annotations

import csv
import json
import math
import shutil
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from ultralytics import YOLO

DESKTOP = Path.home() / "Desktop"
BASE = DESKTOP / "cleanroom-training" / "roi7-manual-v1"
OUT = DESKTOP / "cleanroom-training" / "roi7-cap-reinforced-v2"
PERSON_MODEL = Path(__file__).resolve().parents[2] / "public" / "models" / "person.onnx"
BASE_WEIGHTS = BASE / "runs" / "roi7-yolo11n-v1" / "weights" / "best.pt"
TARGETS = ["20261203-000141.jpg", "20261202-163038.jpg"]
CLASS_COUNT = 7


def letterbox_rgb(rgb: np.ndarray, size: int) -> tuple[np.ndarray, tuple[float, int, int]]:
    height, width = rgb.shape[:2]
    scale = min(size / width, size / height)
    resized_width = round(width * scale)
    resized_height = round(height * scale)
    pad_left = (size - resized_width) // 2
    pad_top = (size - resized_height) // 2
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    canvas[pad_top:pad_top + resized_height, pad_left:pad_left + resized_width] = cv2.resize(
        rgb, (resized_width, resized_height), interpolation=cv2.INTER_LINEAR
    )
    return canvas, (scale, pad_left, pad_top)


def iou(first: tuple[float, ...], second: tuple[float, ...]) -> float:
    left = max(first[0], second[0])
    top = max(first[1], second[1])
    right = min(first[2], second[2])
    bottom = min(first[3], second[3])
    intersection = max(0.0, right - left) * max(0.0, bottom - top)
    first_area = max(0.0, first[2] - first[0]) * max(0.0, first[3] - first[1])
    second_area = max(0.0, second[2] - second[0]) * max(0.0, second[3] - second[1])
    return intersection / max(1e-9, first_area + second_area - intersection)


def detect_primary_person(session: ort.InferenceSession, rgb: np.ndarray) -> tuple[float, float, float, float]:
    height, width = rgb.shape[:2]
    canvas, (scale, pad_left, pad_top) = letterbox_rgb(rgb, 320)
    tensor = np.transpose(canvas.astype(np.float32) / 255.0, (2, 0, 1))[None]
    output = session.run(None, {session.get_inputs()[0].name: tensor})[0]
    if output.shape[1] == 84:
        rows = output[0].T
    else:
        rows = output[0]

    candidates: list[tuple[float, tuple[float, float, float, float]]] = []
    for row in rows:
        class_id = int(np.argmax(row[4:]))
        confidence = float(row[4 + class_id])
        if class_id != 0 or confidence < 0.25:
            continue
        center_x, center_y, box_width, box_height = map(float, row[:4])
        box = (
            max(0.0, (center_x - box_width / 2 - pad_left) / scale),
            max(0.0, (center_y - box_height / 2 - pad_top) / scale),
            min(float(width), (center_x + box_width / 2 - pad_left) / scale),
            min(float(height), (center_y + box_height / 2 - pad_top) / scale),
        )
        if box[2] > box[0] and box[3] > box[1]:
            candidates.append((confidence, box))

    ordered = sorted(candidates, key=lambda item: item[0], reverse=True)
    kept: list[tuple[float, tuple[float, float, float, float]]] = []
    for candidate in ordered:
        if all(iou(candidate[1], previous[1]) <= 0.45 for previous in kept):
            kept.append(candidate)
    if not kept:
        raise RuntimeError("Primary-person detector returned no person box for a cap-training sample")

    image_area = width * height
    largest_area = max((box[2] - box[0]) * (box[3] - box[1]) for _, box in kept)
    near_largest = [
        candidate for candidate in kept
        if largest_area - (candidate[1][2] - candidate[1][0]) * (candidate[1][3] - candidate[1][1]) <= image_area * 0.015
    ]

    def selection_key(candidate):
        confidence, box = candidate
        center_distance = math.hypot((box[0] + box[2]) / (2 * width) - 0.5,
                                     (box[1] + box[3]) / (2 * height) - 0.5)
        area = (box[2] - box[0]) * (box[3] - box[1])
        return (-center_distance, area, confidence)

    return max(near_largest, key=selection_key)[1]


def read_labels(path: Path) -> list[tuple[int, float, float, float, float]]:
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        values = line.split()
        rows.append((int(values[0]), *map(float, values[1:5])))
    return rows


def write_person_crop(image_path: Path, label_path: Path, session: ort.InferenceSession) -> dict:
    with Image.open(image_path) as opened:
        image = ImageOps.exif_transpose(opened).convert("RGB")
    rgb = np.asarray(image)
    width, height = image.size
    x1, y1, x2, y2 = detect_primary_person(session, rgb)
    person_width, person_height = x2 - x1, y2 - y1
    left = max(0, int(np.floor(x1 - person_width * 0.23)))
    top = max(0, int(np.floor(y1 - person_height * 0.12)))
    right = min(width, int(np.ceil(x2 + person_width * 0.23)))
    bottom = min(height, int(np.ceil(y2 + person_height * 0.12)))
    if right <= left or bottom <= top:
        raise RuntimeError(f"Invalid primary-person crop for {image_path.name}")

    crop = image.crop((left, top, right, bottom))
    crop_name = f"{image_path.stem}_person-crop.jpg"
    crop_path = image_path.with_name(crop_name)
    crop.save(crop_path, format="JPEG", quality=95, optimize=True)

    crop_width, crop_height = crop.size
    transformed = []
    for class_id, cx, cy, box_width, box_height in read_labels(label_path):
        box_left = max(float(left), (cx - box_width / 2) * width)
        box_top = max(float(top), (cy - box_height / 2) * height)
        box_right = min(float(right), (cx + box_width / 2) * width)
        box_bottom = min(float(bottom), (cy + box_height / 2) * height)
        if box_right <= box_left or box_bottom <= box_top:
            continue
        crop_cx = ((box_left + box_right) / 2 - left) / crop_width
        crop_cy = ((box_top + box_bottom) / 2 - top) / crop_height
        crop_bw = (box_right - box_left) / crop_width
        crop_bh = (box_bottom - box_top) / crop_height
        transformed.append(f"{class_id} {crop_cx:.8f} {crop_cy:.8f} {crop_bw:.8f} {crop_bh:.8f}")

    crop_label = label_path.with_name(f"{image_path.stem}_person-crop.txt")
    crop_label.write_text("\n".join(transformed) + "\n", encoding="utf-8")
    return {
        "sourcePhoto": image_path.name,
        "personCrop": crop_name,
        "cropBounds": [left, top, right, bottom],
        "sourceBoxCount": len(read_labels(label_path)),
        "cropBoxCount": len(transformed),
        "sourceClass0BoxCount": sum(class_id == 0 for class_id, *_ in read_labels(label_path)),
    }


def build_dataset() -> dict:
    if OUT.exists():
        raise FileExistsError(f"Refusing to overwrite {OUT}")
    source_dataset = BASE / "roi-detection"
    target_dataset = OUT / "roi-detection"
    shutil.copytree(source_dataset, target_dataset)

    audit_path = BASE / "roi7-annotation-audit.csv"
    with audit_path.open(encoding="utf-8-sig", newline="") as stream:
        audit_rows = list(csv.DictReader(stream))
    moved_group = [row for row in audit_rows if row["group"] == "batch-16" and row["split"] == "validation"]
    moved_photos = []
    for row in moved_group:
        name = row["photo"]
        old_image = target_dataset / "images" / "val" / name
        old_label = target_dataset / "labels" / "val" / f"{Path(name).stem}.txt"
        new_image = target_dataset / "images" / "train" / name
        new_label = target_dataset / "labels" / "train" / f"{Path(name).stem}.txt"
        if not old_image.is_file() or not old_label.is_file():
            raise FileNotFoundError(f"Missing validation sample for group move: {name}")
        shutil.move(str(old_image), str(new_image))
        shutil.move(str(old_label), str(new_label))
        moved_photos.append(name)

    person_session = ort.InferenceSession(str(PERSON_MODEL), providers=["CPUExecutionProvider"])
    crop_records = []
    for name in TARGETS:
        original_split = next(
            (split for split in ("train", "val", "test")
             if (target_dataset / "images" / split / name).is_file()), None
        )
        if original_split is None:
            raise FileNotFoundError(f"Target source photo is missing from the reviewed ROI7 dataset: {name}")
        if original_split != "train":
            raise RuntimeError(f"Target must be in training after group-safe re-split, found {original_split}: {name}")
        image_path = target_dataset / "images" / "train" / name
        label_path = target_dataset / "labels" / "train" / f"{Path(name).stem}.txt"
        crop_records.append(write_person_crop(image_path, label_path, person_session))

    with (target_dataset / "dataset.yaml").open("w", encoding="utf-8") as stream:
        stream.write(f'path: "{target_dataset.resolve().as_posix()}"\n')
        stream.write("train: images/train\nval: images/val\ntest: images/test\nnames:\n")
        for index, name in enumerate(["cap", "mask", "coverall", "hand_right", "hand_left", "shoe_right", "shoe_left"]):
            stream.write(f"  {index}: {name}\n")

    metadata = {
        "modelVersion": "roi7-yolo11n-cap-reinforced-v2",
        "scope": "ROI localization only. No PASS/NG photo classifier training.",
        "baseModel": str(BASE_WEIGHTS),
        "targetPhotos": TARGETS,
        "trainingInput": "Original reviewed full photos plus exact YOLO primary-person crops using the production 23% X / 12% Y margin.",
        "movedValidationCaptureGroupToTrain": moved_photos,
        "independentTestSetPreserved": True,
        "personCrops": crop_records,
        "confidenceThreshold": 0.25,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "training-plan.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
    return metadata


def train(metadata: dict) -> None:
    data = OUT / "roi-detection" / "dataset.yaml"
    model = YOLO(str(BASE_WEIGHTS))
    model.train(
        data=str(data), imgsz=640, epochs=60, batch=8, device="0", workers=4,
        project=str(OUT / "runs"), name="roi7-yolo11n-cap-v2", exist_ok=False,
        seed=20261224, patience=12, close_mosaic=8, mosaic=0.0,
        rect=False, fliplr=0.0, flipud=0.0, degrees=2.0, translate=0.025,
        scale=0.12, hsv_h=0.01, hsv_s=0.12, hsv_v=0.12, amp=True,
        plots=True, verbose=True, lr0=0.001, lrf=0.05, warmup_epochs=1.0,
    )
    run_dir = Path(model.trainer.save_dir)
    best_path = run_dir / "weights" / "best.pt"
    if not best_path.is_file():
        raise FileNotFoundError(f"Training did not produce {best_path}")

    best = YOLO(str(best_path))
    validation = best.val(data=str(data), split="val", imgsz=640, batch=8, device="0", plots=True)
    test = best.val(data=str(data), split="test", imgsz=640, batch=8, device="0", plots=True)
    onnx_path = best.export(format="onnx", imgsz=640, dynamic=False, simplify=True, opset=12,
                            half=False, device="0")
    report = {
        **metadata,
        "bestWeights": str(best_path),
        "onnx": str(onnx_path),
        "validationMetrics": {
            "map50": float(validation.box.map50), "map50_95": float(validation.box.map),
            "precision": float(validation.box.mp), "recall": float(validation.box.mr),
            "perClassMap50": [float(value) for value in validation.box.ap50],
        },
        "testMetrics": {
            "map50": float(test.box.map50), "map50_95": float(test.box.map),
            "precision": float(test.box.mp), "recall": float(test.box.mr),
            "perClassMap50": [float(value) for value in test.box.ap50],
        },
        "promotionStatus": "candidate_only_until_exact-browser-pipeline-7-photo-test-passes",
    }
    (OUT / "roi7-cap-reinforced-v2-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    shutil.copy2(onnx_path, OUT / "roi7-yolo11n-cap-reinforced-v2.onnx")
    print(json.dumps(report, ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    plan = build_dataset()
    print(json.dumps({"dataset": str(OUT), **plan}, ensure_ascii=False, indent=2), flush=True)
    train(plan)
