"""Evaluate and render the seven-ROI locator on the held-out test photos."""
from __future__ import annotations

import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from ultralytics import YOLO

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = Path.home() / "Desktop" / "cleanroom-training" / "roi7-manual-v1"
DATASET = OUTPUT / "roi-detection"
MODEL_PATH = OUTPUT / "runs" / "roi7-yolo11n-v1" / "weights" / "best.pt"
CONFIDENCE = 0.25
MIN_CONFIDENCE = 0.01
IOU_NMS = 0.50
SWEEP_THRESHOLDS = (0.25, 0.10, 0.05, 0.03, 0.01)
COLORS = [(190, 45, 150), (20, 160, 180), (220, 160, 35), (50, 110, 210),
          (50, 110, 210), (45, 150, 95), (45, 150, 95)]


def iou(a, b):
    x1, y1 = max(a[0], b[0]), max(a[1], b[1])
    x2, y2 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, x2 - x1) * max(0, y2 - y1)
    area_a = max(0, a[2] - a[0]) * max(0, a[3] - a[1])
    area_b = max(0, b[2] - b[0]) * max(0, b[3] - b[1])
    return inter / max(1e-9, area_a + area_b - inter)


def read_gt(path, width, height):
    result = defaultdict(list)
    if not path.is_file():
        return result
    for line in path.read_text(encoding="utf-8").splitlines():
        values = [float(value) for value in line.split()]
        class_id = int(values[0])
        cx, cy, bw, bh = values[1:]
        result[class_id].append(((cx - bw / 2) * width, (cy - bh / 2) * height,
                                 (cx + bw / 2) * width, (cy + bh / 2) * height))
    return result


def dashed_line(draw, start, end, fill, width=4, dash=14, gap=9):
    x1, y1 = start
    x2, y2 = end
    length = ((x2 - x1) ** 2 + (y2 - y1) ** 2) ** 0.5
    if length <= 0:
        return
    dx, dy = (x2 - x1) / length, (y2 - y1) / length
    position = 0.0
    while position < length:
        end_position = min(length, position + dash)
        draw.line((x1 + dx * position, y1 + dy * position,
                   x1 + dx * end_position, y1 + dy * end_position), fill=fill, width=width)
        position += dash + gap


def draw_overlay(image, gt, predictions, names, output_path):
    draw = ImageDraw.Draw(image)
    try:
        font = ImageFont.truetype("arial.ttf", max(18, image.width // 95))
    except OSError:
        font = ImageFont.load_default()
    for class_id in range(len(names)):
        color = COLORS[class_id]
        for box in gt.get(class_id, []):
            left, top, right, bottom = [int(round(value)) for value in box]
            dashed_line(draw, (left, top), (right, top), (60, 240, 130), 4)
            dashed_line(draw, (right, top), (right, bottom), (60, 240, 130), 4)
            dashed_line(draw, (right, bottom), (left, bottom), (60, 240, 130), 4)
            dashed_line(draw, (left, bottom), (left, top), (60, 240, 130), 4)
            draw.text((left, max(0, top - 34)), f"GT {class_id + 1:02d} {names[class_id]}",
                      font=font, fill=(20, 60, 30), stroke_width=3, stroke_fill=(150, 255, 180))
        for box, score in predictions.get(class_id, []):
            left, top, right, bottom = [int(round(value)) for value in box]
            draw.rectangle((left, top, right, bottom), outline=(255, 60, 50), width=6)
            draw.text((left, min(image.height - 40, bottom + 3)),
                      f"DET {class_id + 1:02d} {names[class_id]} {score:.2f}",
                      font=font, fill=(255, 255, 255), stroke_width=4, stroke_fill=(165, 25, 20))
    image.save(output_path, format="JPEG", quality=93, optimize=True)


def main():
    model = YOLO(str(MODEL_PATH))
    names = [model.names[i] for i in sorted(model.names)]
    test_images = sorted((DATASET / "images" / "test").glob("*.jpg"))
    overlay_dir = OUTPUT / "test-predictions"
    overlay_dir.mkdir(parents=True, exist_ok=True)
    rows = []
    summary = {name: Counter() for name in names}
    threshold_summary = {threshold: {name: Counter() for name in names} for threshold in SWEEP_THRESHOLDS}
    contact_tiles = []

    for image_path in test_images:
        prediction = model.predict(str(image_path), imgsz=640, conf=MIN_CONFIDENCE, iou=IOU_NMS,
                                   device=0, verbose=False, workers=0)[0]
        with Image.open(image_path) as opened:
            image = opened.convert("RGB")
        width, height = image.size
        label_path = DATASET / "labels" / "test" / f"{image_path.stem}.txt"
        truth = read_gt(label_path, width, height)
        found = defaultdict(list)
        if prediction.boxes is not None:
            boxes = prediction.boxes.xyxy.detach().cpu().numpy()
            classes = prediction.boxes.cls.detach().cpu().numpy().astype(int)
            scores = prediction.boxes.conf.detach().cpu().numpy()
            for box, class_id, score in zip(boxes, classes, scores):
                found[class_id].append((tuple(float(v) for v in box.tolist()), float(score)))

        for class_id, class_name in enumerate(names):
            gt_boxes = truth.get(class_id, [])
            all_pred_boxes = found.get(class_id, [])
            pred_boxes = [value for value in all_pred_boxes if value[1] >= CONFIDENCE]
            top = max(pred_boxes, key=lambda value: value[1]) if pred_boxes else None
            best_iou = iou(gt_boxes[0], top[0]) if gt_boxes and top else 0.0
            success = bool(gt_boxes and top and best_iou >= 0.5)
            summary[class_name]["gt"] += len(gt_boxes)
            summary[class_name]["pred"] += len(pred_boxes)
            summary[class_name]["matched_iou50"] += int(success)
            summary[class_name]["missed"] += int(bool(gt_boxes) and not success)
            summary[class_name]["extra"] += max(0, len(pred_boxes) - len(gt_boxes))
            rows.append({"photo": image_path.name, "classId": class_id, "class": class_name,
                         "gtCount": len(gt_boxes), "predCount": len(pred_boxes),
                         "topConfidence": None if top is None else round(top[1], 5),
                         "topConfidenceIou": round(best_iou, 5) if top else None,
                         "iouAtLeast0_50": success})
            for threshold in SWEEP_THRESHOLDS:
                candidates = [value for value in all_pred_boxes if value[1] >= threshold]
                selected = max(candidates, key=lambda value: value[1]) if candidates else None
                candidate_iou = iou(gt_boxes[0], selected[0]) if gt_boxes and selected else 0.0
                counts = threshold_summary[threshold][class_name]
                counts["gt"] += len(gt_boxes)
                counts["pred"] += len(candidates)
                counts["matched_iou50"] += int(bool(gt_boxes and selected and candidate_iou >= 0.5))
                counts["missed"] += int(bool(gt_boxes) and not selected or bool(gt_boxes and selected and candidate_iou < 0.5))
                counts["extra"] += max(0, len(candidates) - len(gt_boxes))

        overlay_path = overlay_dir / image_path.name
        draw_overlay(image, truth, found, names, overlay_path)
        tile = Image.open(overlay_path).convert("RGB")
        tile.thumbnail((360, 270), Image.Resampling.LANCZOS)
        contact_tiles.append((image_path.name, tile.copy()))
        tile.close()

    with (OUTPUT / "roi7-test-per-box.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)

    class_summary = {}
    for class_name, counts in summary.items():
        gt_count = counts["gt"]
        class_summary[class_name] = {
            **dict(counts),
            "recall_iou50": counts["matched_iou50"] / gt_count if gt_count else None,
        }
    sweep_report = {}
    for threshold, classes in threshold_summary.items():
        sweep_report[str(threshold)] = {}
        for class_name, counts in classes.items():
            gt_count = counts["gt"]
            sweep_report[str(threshold)][class_name] = {
                **dict(counts),
                "recall_iou50": counts["matched_iou50"] / gt_count if gt_count else None,
            }
    report = {"model": str(MODEL_PATH), "testPhotos": len(test_images),
              "confidenceThreshold": CONFIDENCE, "nmsIouThreshold": IOU_NMS,
              "matchRule": "highest-confidence prediction of each class, correct when IoU >= 0.50",
              "classes": class_summary,
              "confidenceSweep": sweep_report}
    (OUTPUT / "roi7-test-per-box-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    columns, tile_w, tile_h = 4, 360, 300
    sheet = Image.new("RGB", (columns * tile_w, ((len(contact_tiles) + columns - 1) // columns) * tile_h), (232, 238, 234))
    sheet_draw = ImageDraw.Draw(sheet)
    for index, (name, tile) in enumerate(contact_tiles):
        x, y = (index % columns) * tile_w, (index // columns) * tile_h
        sheet.paste(tile, (x, y + 26))
        sheet_draw.text((x + 6, y + 5), name, fill=(30, 52, 44))
    sheet.save(OUTPUT / "roi7-test-overlay-contact-sheet.jpg", quality=90, optimize=True)
    print(json.dumps(report, ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    main()
