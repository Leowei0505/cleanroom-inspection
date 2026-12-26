"""Fine-tune and evaluate ROI7 in the same primary-person crop used by the app."""
from __future__ import annotations

import csv
import importlib.util
import json
import shutil
from pathlib import Path

import onnxruntime as ort
from PIL import Image, ImageOps
from ultralytics import YOLO

DESKTOP = Path.home() / "Desktop"
V2 = DESKTOP / "cleanroom-training" / "roi7-cap-reinforced-v2"
OUT = DESKTOP / "cleanroom-training" / "roi7-personcrop-v3"
BASE_WEIGHTS = V2 / "runs" / "roi7-yolo11n-cap-v2" / "weights" / "best.pt"
PERSON_MODEL = Path(__file__).resolve().parents[2] / "public" / "models" / "person.onnx"
TARGETS = {"20261203-000141.jpg", "20261202-163038.jpg"}
CLASS_NAMES = ["cap", "mask", "coverall", "hand_right", "hand_left", "shoe_right", "shoe_left"]

spec = importlib.util.spec_from_file_location("cap_reinforced_v2", Path(__file__).with_name("train_cap_reinforced_v2.py"))
helper = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(helper)


def write_person_crop(source_image: Path, source_label: Path, destination_images: Path,
                      destination_labels: Path, person_session: ort.InferenceSession) -> tuple[Path, Path, dict]:
    with Image.open(source_image) as opened:
        image = ImageOps.exif_transpose(opened).convert("RGB")
    rgb = __import__("numpy").asarray(image)
    width, height = image.size
    x1, y1, x2, y2 = helper.detect_primary_person(person_session, rgb)
    person_width, person_height = x2 - x1, y2 - y1
    left = max(0, int(__import__("math").floor(x1 - person_width * 0.23)))
    top = max(0, int(__import__("math").floor(y1 - person_height * 0.12)))
    right = min(width, int(__import__("math").ceil(x2 + person_width * 0.23)))
    bottom = min(height, int(__import__("math").ceil(y2 + person_height * 0.12)))
    if right <= left or bottom <= top:
        raise RuntimeError(f"Invalid primary-person crop for {source_image.name}")

    crop = image.crop((left, top, right, bottom))
    crop_stem = f"{source_image.stem}_personcrop"
    image_path = destination_images / f"{crop_stem}.jpg"
    label_path = destination_labels / f"{crop_stem}.txt"
    crop.save(image_path, format="JPEG", quality=95, optimize=True)
    crop_width, crop_height = crop.size
    transformed = []
    for class_id, cx, cy, box_width, box_height in helper.read_labels(source_label):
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
    label_path.write_text("\n".join(transformed) + "\n", encoding="utf-8")
    return image_path, label_path, {"source": source_image.name, "crop": image_path.name,
                                  "bounds": [left, top, right, bottom],
                                  "sourceBoxes": len(helper.read_labels(source_label)),
                                  "cropBoxes": len(transformed)}


def prepare() -> dict:
    if OUT.exists():
        raise FileExistsError(f"Refusing to overwrite {OUT}")
    source = V2 / "roi-detection"
    dataset = OUT / "roi-detection"
    records = []
    target_crops: dict[str, tuple[Path, Path]] = {}
    person_session = ort.InferenceSession(str(PERSON_MODEL), providers=["CPUExecutionProvider"])

    for split in ("train", "val", "test"):
        image_destination = dataset / "images" / split
        label_destination = dataset / "labels" / split
        image_destination.mkdir(parents=True, exist_ok=True)
        label_destination.mkdir(parents=True, exist_ok=True)
        source_images = sorted((source / "images" / split).glob("*.jpg"))
        original_images = [path for path in source_images if not path.stem.endswith("_person-crop")]
        for source_image in original_images:
            source_label = source / "labels" / split / f"{source_image.stem}.txt"
            if not source_label.is_file():
                raise FileNotFoundError(source_label)
            crop_image, crop_label, record = write_person_crop(
                source_image, source_label, image_destination, label_destination, person_session
            )
            record["split"] = split
            records.append(record)
            if source_image.name in TARGETS:
                if split != "train":
                    raise RuntimeError(f"Target cap photo must be in train after group-safe re-split: {source_image.name}")
                target_crops[source_image.name] = (crop_image, crop_label)

    if set(target_crops) != TARGETS:
        raise RuntimeError(f"Missing target crops, found {sorted(target_crops)}")

    repeats = []
    for name, (image_path, label_path) in target_crops.items():
        for repeat in range(1, 4):
            repeated_image = image_path.with_name(f"{image_path.stem}_focus{repeat}.jpg")
            repeated_label = label_path.with_name(f"{label_path.stem}_focus{repeat}.txt")
            shutil.copy2(image_path, repeated_image)
            shutil.copy2(label_path, repeated_label)
            repeats.append({"source": name, "repeat": repeated_image.name})

    dataset_yaml = dataset / "dataset.yaml"
    dataset_yaml.write_text(
        f'path: "{dataset.resolve().as_posix()}"\n'
        "train: images/train\nval: images/val\ntest: images/test\nnames:\n"
        + "".join(f"  {index}: {name}\n" for index, name in enumerate(CLASS_NAMES)),
        encoding="utf-8",
    )
    counts = {}
    for split in ("train", "val", "test"):
        counts[split] = len(list((dataset / "images" / split).glob("*.jpg")))
    metadata = {
        "modelVersion": "roi7-yolo11n-personcrop-v3",
        "scope": "ROI localization only. No PASS/NG photo classifier training.",
        "baseWeights": str(BASE_WEIGHTS),
        "productionInput": "All original reviewed images converted to YOLO-selected primary-person crops with X 23% and Y 12% margins.",
        "targetHardExamples": sorted(TARGETS),
        "targetHardExampleRepeats": repeats,
        "splitImageCounts": counts,
        "independentTestGroupPreserved": True,
        "personCropRecords": records,
        "confidenceThreshold": 0.25,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "training-plan.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
    with (OUT / "person-crop-manifest.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["source", "crop", "split", "bounds", "sourceBoxes", "cropBoxes"])
        writer.writeheader()
        writer.writerows(records)
    return metadata


def train(metadata: dict) -> None:
    dataset = OUT / "roi-detection" / "dataset.yaml"
    model = YOLO(str(BASE_WEIGHTS))
    model.train(
        data=str(dataset), imgsz=640, epochs=60, batch=8, device="0", workers=4,
        project=str(OUT / "runs"), name="roi7-yolo11n-personcrop-v3", exist_ok=False,
        seed=20261225, patience=12, close_mosaic=8, mosaic=0.0, rect=False,
        fliplr=0.0, flipud=0.0, degrees=2.0, translate=0.025, scale=0.12,
        hsv_h=0.01, hsv_s=0.12, hsv_v=0.12, amp=True, plots=True, verbose=True,
        lr0=0.0008, lrf=0.05, warmup_epochs=1.0,
    )
    run = Path(model.trainer.save_dir)
    best_path = run / "weights" / "best.pt"
    if not best_path.is_file():
        raise FileNotFoundError(best_path)
    best = YOLO(str(best_path))
    val = best.val(data=str(dataset), split="val", imgsz=640, batch=8, device="0", plots=True)
    test = best.val(data=str(dataset), split="test", imgsz=640, batch=8, device="0", plots=True)
    onnx_path = best.export(format="onnx", imgsz=640, dynamic=False, simplify=True, opset=12,
                            half=False, device="0")
    report = {
        **metadata,
        "bestWeights": str(best_path),
        "onnx": str(onnx_path),
        "validationMetrics": {
            "map50": float(val.box.map50), "map50_95": float(val.box.map),
            "precision": float(val.box.mp), "recall": float(val.box.mr),
            "perClassMap50": [float(value) for value in val.box.ap50],
        },
        "testMetrics": {
            "map50": float(test.box.map50), "map50_95": float(test.box.map),
            "precision": float(test.box.mp), "recall": float(test.box.mr),
            "perClassMap50": [float(value) for value in test.box.ap50],
        },
        "promotionStatus": "candidate-only-until-seven-photo-browser-replay-passes",
    }
    (OUT / "roi7-personcrop-v3-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    shutil.copy2(onnx_path, OUT / "roi7-yolo11n-personcrop-v3.onnx")
    print(json.dumps(report, ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    plan = prepare()
    print(json.dumps({"dataset": str(OUT), **plan}, ensure_ascii=False, indent=2), flush=True)
    train(plan)
