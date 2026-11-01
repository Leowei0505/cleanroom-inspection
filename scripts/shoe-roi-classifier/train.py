"""Train and evaluate a local ResNet18 classifier on labeled Pose foot ROIs."""

from __future__ import annotations

import argparse
import hashlib
import json
import random
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps
from torch import nn
from torch.utils.data import DataLoader, Dataset, WeightedRandomSampler
from torchvision import models, transforms


IMAGE_SIZE = 224
PASS = 1
NG = 0
PASS_THRESHOLD = 0.97
REVIEWED_HARD_NEGATIVES = Path(__file__).with_name("reviewed-hard-negatives-v1.json")


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def prepare_samples(test_root: Path, catalog_root: Path, output_root: Path):
    labels = json.loads((test_root / "shoe-review-labels.json").read_text(encoding="utf-8"))
    index = json.loads((test_root / "samples-index.json").read_text(encoding="utf-8"))
    by_hash = {row.get("sha256"): row for row in index["samples"]}
    rows = []
    output_images = output_root / "crops"
    output_images.mkdir(parents=True, exist_ok=False)

    for image_hash, side_labels in labels.items():
        sample = by_hash.get(image_hash)
        if not sample:
            raise ValueError(f"Photo label has no sample-index entry: {image_hash}")
        image_path = test_root / Path(sample["relativePath"])
        if digest(image_path) != image_hash:
            raise ValueError(f"Photo hash changed since review: {image_path}")
        analysis = sample.get("analysis", {})
        roi_entries = analysis.get("roiSet", {}).get("mainRois", [])
        rois = {roi.get("id"): roi for roi in roi_entries}
        with Image.open(image_path) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
            width, height = image.size
            for side in ("leftFoot", "rightFoot"):
                label = side_labels.get(side)
                roi = rois.get(side)
                if label not in {"PASS", "NG"} or not roi:
                    continue
                box = pixel_bounds(roi, width, height)
                crop = image.crop(box)
                name = f"{test_root.name.lower()}-{image_hash[:12]}-{side}.jpg"
                crop.save(output_images / name, quality=95)
                row = {
                    "sampleId": f"{test_root.name.lower()}-{image_hash[:12]}-{side}",
                    "image": f"crops/{name}",
                    "label": label,
                    "sourceGroup": side_labels.get("sourceGroup") or f"{test_root.name}-photo-{image_hash}",
                    "sourceType": "reviewed_worn_foot_roi",
                    "relativePath": f"{test_root.name}/{sample['relativePath']}",
                    "side": side,
                    "roi": roi,
                    "sourceSha256": image_hash,
                }
                split = side_labels.get("split")
                if split in {"train", "test"}:
                    row["split"] = split
                rows.append(row)

    if REVIEWED_HARD_NEGATIVES.is_file():
        reviewed = json.loads(REVIEWED_HARD_NEGATIVES.read_text(encoding="utf-8"))
        for sample in reviewed.get("samples", []):
            image_path = (Path.home() / "Desktop" / sample["desktopRelativePath"]).resolve()
            if not image_path.is_file() or digest(image_path) != sample["sha256"]:
                raise ValueError(f"Reviewed hard-negative image missing or changed: {sample['desktopRelativePath']}")
            with Image.open(image_path) as source:
                image = ImageOps.exif_transpose(source).convert("RGB")
                width, height = image.size
                for side in ("leftFoot", "rightFoot"):
                    roi = sample["rois"][side]
                    box = pixel_bounds(roi, width, height)
                    name = f"reviewed-{sample['sha256'][:12]}-{side}.jpg"
                    image.crop(box).save(output_images / name, quality=95)
                    rows.append({
                        "sampleId": f"reviewed-{sample['sha256'][:12]}-{side}",
                        "image": f"crops/{name}", "label": "NG",
                        "sourceGroup": sample["sourceGroup"], "sourceType": "user_confirmed_hard_negative_roi",
                        "relativePath": sample["desktopRelativePath"], "side": side,
                        "roi": roi, "sourceSha256": sample["sha256"], "split": "train",
                    })

    # Keep known regression shoes in validation; the originals are retained in
    # the generated YOLO dataset because the source images are not in this checkout.
    source_manifest = Path(__file__).resolve().parents[1] / "foot-classifier" / "sources-v2.json"
    curated = json.loads(source_manifest.read_text(encoding="utf-8"))
    known_ng_root = Path.home() / "Desktop/cleanroom-training/cleanroom-shoe-yolo-v3/images/known-ng"
    selected = {"phase5-11-black-general-shoe", "phase5-11-white-general-shoe"}
    for source_row in curated["sources"]:
        if source_row.get("sourceId") not in selected:
            continue
        image_path = known_ng_root / f"{source_row['sourceId']}s.jpg"
        if not image_path.is_file():
            raise FileNotFoundError(f"Missing reviewed NG regression image: {image_path}")
        with Image.open(image_path) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
            for side in ("leftFoot", "rightFoot"):
                roi = source_row.get("roiPixelBounds", {}).get(side)
                if not roi:
                    raise ValueError(f"Missing reviewed {side} ROI: {source_row['sourceId']}")
                box = (roi["x"], roi["y"], roi["x"] + roi["width"], roi["y"] + roi["height"])
                name = f"curated-{source_row['sourceId']}-{side}.jpg"
                image.crop(box).save(output_images / name, quality=95)
                rows.append({
                    "sampleId": f"{source_row['sourceId']}-{side}",
                    "image": f"crops/{name}",
                    "label": source_row["label"],
                    "sourceGroup": source_row["sourceGroup"],
                    "sourceType": "known_ng_regression_roi",
                    "relativePath": source_row["imagePath"],
                    "side": side,
                    "roi": roi,
                    "sourceSha256": digest(image_path),
                    "split": "train" if source_row["sourceId"] == "phase5-11-white-general-shoe" else "test",
                })

    # The user confirms these eight catalog images show accepted cleanroom shoes.
    catalog_rois = {
        "leftFoot": (0.16, 0.30, 0.40, 0.68),
        "rightFoot": (0.49, 0.30, 0.39, 0.68),
    }
    for image_path in sorted(catalog_root.glob("*")):
        if image_path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
            continue
        with Image.open(image_path) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
            width, height = image.size
            for side, normalized in catalog_rois.items():
                box = normalized_bounds(normalized, width, height)
                name = f"catalog-{image_path.stem}-{side}.jpg"
                image.crop(box).save(output_images / name, quality=95)
                rows.append({
                    "sampleId": f"catalog-{image_path.stem}-{side}",
                    "image": f"crops/{name}",
                    "label": "PASS",
                    "sourceGroup": f"supplier-catalog-{image_path.stem}",
                    "sourceType": "confirmed_cleanroom_shoe_catalog_roi",
                    "relativePath": str(image_path),
                    "side": side,
                    "roi": normalized,
                    "sourceSha256": digest(image_path),
                })

    return rows


def pixel_bounds(roi, width, height):
    return normalized_bounds((roi["x"], roi["y"], roi["width"], roi["height"]), width, height)


def normalized_bounds(roi, width, height):
    x, y, box_width, box_height = roi
    left = max(0, min(width - 1, int(x * width)))
    top = max(0, min(height - 1, int(y * height)))
    right = max(left + 1, min(width, int((x + box_width) * width + 0.999)))
    bottom = max(top + 1, min(height, int((y + box_height) * height + 0.999)))
    return left, top, right, bottom


def assign_split(rows):
    reviewed_groups = sorted({row["sourceGroup"] for row in rows if row["sourceType"] == "reviewed_worn_foot_roi"})
    pass_groups = [group for group in reviewed_groups if any(row["sourceGroup"] == group and row["label"] == "PASS" for row in rows)]
    pass_test_groups = {group for group in pass_groups if int(hashlib.sha256(group.encode()).hexdigest()[:8], 16) % 5 == 0}
    for row in rows:
        if row["sourceType"] == "reviewed_worn_foot_roi" and row.get("split") not in {"train", "test"}:
            row["split"] = "test" if row["label"] == "PASS" and row["sourceGroup"] in pass_test_groups else "train"
        elif row["sourceType"] == "confirmed_cleanroom_shoe_catalog_roi":
            row["split"] = "train"
    return rows


def validate_group_splits(rows):
    splits_by_group = {}
    for row in rows:
        previous = splits_by_group.setdefault(row["sourceGroup"], row["split"])
        if previous != row["split"]:
            raise ValueError(f"Source group leaks across train/test: {row['sourceGroup']}")


class FootRoiDataset(Dataset):
    def __init__(self, rows, root, training=False):
        self.rows = rows
        self.root = root
        self.transform = transforms.Compose([
            transforms.RandomResizedCrop(IMAGE_SIZE, scale=(0.82, 1.0)) if training else transforms.Resize((IMAGE_SIZE, IMAGE_SIZE)),
            transforms.RandomHorizontalFlip() if training else transforms.Lambda(lambda image: image),
            transforms.ColorJitter(brightness=0.2, contrast=0.2, saturation=0.3, hue=0.25) if training else transforms.Lambda(lambda image: image),
            transforms.ToTensor(),
            transforms.Normalize(mean=(0.485, 0.456, 0.406), std=(0.229, 0.224, 0.225)),
        ])

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        row = self.rows[index]
        with Image.open(self.root / row["image"]) as image:
            tensor = self.transform(image.convert("RGB"))
        return tensor, PASS if row["label"] == "PASS" else NG


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--test-root", type=Path, default=Path.home() / "Desktop/Test1021")
    parser.add_argument("--catalog-root", type=Path, default=Path.home() / "Desktop/shoes")
    parser.add_argument("--output", type=Path, default=Path.home() / "Desktop/cleanroom-training/shoe-roi-resnet18-v1")
    parser.add_argument("--epochs", type=int, default=24)
    parser.add_argument("--seed", type=int, default=20261029)
    args = parser.parse_args()
    if args.output.exists():
        raise SystemExit(f"Output already exists; refusing to overwrite: {args.output}")
    if args.epochs < 1:
        raise SystemExit("epochs must be positive")

    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.cuda.manual_seed_all(args.seed)
    args.output.mkdir(parents=True)
    rows = assign_split(prepare_samples(args.test_root, args.catalog_root, args.output))
    validate_group_splits(rows)
    train_rows = [row for row in rows if row["split"] == "train"]
    test_rows = [row for row in rows if row["split"] == "test"]
    if not train_rows or not test_rows or {row["label"] for row in train_rows} != {"PASS", "NG"}:
        raise SystemExit("Training needs PASS and NG examples plus a held-out photo group.")

    device = "cuda" if torch.cuda.is_available() else "cpu"
    weights = models.ResNet18_Weights.DEFAULT
    model = models.resnet18(weights=weights)
    for parameter in model.parameters():
        parameter.requires_grad = False
    model.layer4.requires_grad_(True)
    model.fc = nn.Linear(model.fc.in_features, 2)
    model.to(device)

    train_dataset = FootRoiDataset(train_rows, args.output, training=True)
    test_dataset = FootRoiDataset(test_rows, args.output, training=False)
    label_counts = {label: sum(row["label"] == label for row in train_rows) for label in ("NG", "PASS")}
    sample_weights = [1.0 / label_counts[row["label"]] for row in train_rows]
    sampler = WeightedRandomSampler(sample_weights, num_samples=len(train_rows), replacement=True)
    train_loader = DataLoader(train_dataset, batch_size=8, sampler=sampler, num_workers=0)
    test_loader = DataLoader(test_dataset, batch_size=16, shuffle=False, num_workers=0)
    criterion = nn.CrossEntropyLoss()
    optimizer = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad), lr=0.0003, weight_decay=0.01)
    history = []
    for epoch in range(args.epochs):
        model.train()
        total_loss = 0.0
        correct = 0
        count = 0
        for images, labels in train_loader:
            images, labels = images.to(device), labels.to(device)
            optimizer.zero_grad(set_to_none=True)
            logits = model(images)
            loss = criterion(logits, labels)
            loss.backward()
            optimizer.step()
            total_loss += loss.item() * len(labels)
            correct += (logits.argmax(1) == labels).sum().item()
            count += len(labels)
        history.append({"epoch": epoch + 1, "loss": total_loss / count, "accuracy": correct / count})

    model.eval()
    predictions = []
    with torch.inference_mode():
        for images, labels in test_loader:
            probs = model(images.to(device)).softmax(1).cpu().numpy()
            for row, actual, probability in zip(test_rows[len(predictions):len(predictions) + len(labels)], labels.tolist(), probs):
                predictions.append({
                    "sampleId": row["sampleId"], "actual": row["label"],
                    "passProbability": float(probability[PASS]),
                    "candidateAt050": "PASS" if probability[PASS] >= 0.5 else "NG",
                })

    for row in predictions:
        probability = row["passProbability"]
        row["candidateAtTriage"] = "PASS" if probability >= PASS_THRESHOLD else "NG"
    false_passes = [row["sampleId"] for row in predictions if row["actual"] == "NG" and row["candidateAtTriage"] == "PASS"]
    false_rejects = [row["sampleId"] for row in predictions if row["actual"] == "PASS" and row["candidateAtTriage"] == "NG"]
    (args.output / "manifest.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    checkpoint = args.output / "resnet18-footwear-roi.pt"
    torch.save({"state_dict": model.cpu().state_dict(), "classes": ["NG", "PASS"], "imageSize": IMAGE_SIZE}, checkpoint)
    dummy = torch.zeros(1, 3, IMAGE_SIZE, IMAGE_SIZE)
    onnx_path = args.output / "resnet18-footwear-roi.onnx"
    torch.onnx.export(model, dummy, onnx_path, input_names=["image"], output_names=["logits"], opset_version=17, dynamo=False)
    report = {
        "model": "ResNet18 ImageNet-pretrained, supervised foot-ROI classifier",
        "weights": weights.url,
        "status": "EXPERIMENTAL_UNCALIBRATED",
        "device": device,
        "imageSize": IMAGE_SIZE,
        "trainingCounts": label_counts,
        "testCounts": {label: sum(row["label"] == label for row in test_rows) for label in ("NG", "PASS")},
        "trainingAugmentations": {"colorJitter": {"brightness": 0.2, "contrast": 0.2, "saturation": 0.3, "hue": 0.25}},
        "trainingSourceGroups": sorted({row["sourceGroup"] for row in train_rows}),
        "testSourceGroups": sorted({row["sourceGroup"] for row in test_rows}),
        "knownLimitation": "White ordinary-shoe negatives now include this user-confirmed case, but it is training data; unseen white shoe styles and capture locations still need separate validation.",
        "releaseEligible": False,
        "releaseBlocker": "Training/holdout has a small, curated shoe set and known reviewed photos; it is not an independent operational validation set.",
        "trainingHistory": history,
        "heldOutPredictions": predictions,
        "triageThresholdResults": {
            "passAtOrAbove": PASS_THRESHOLD,
            "otherwise": "NG",
            "falsePassCount": len(false_passes),
            "falsePassSampleIds": false_passes,
            "falseRejectCount": len(false_rejects),
            "falseRejectSampleIds": false_rejects,
        },
        "thresholds": {"passAtOrAbove": PASS_THRESHOLD, "otherwise": "NG", "status": "provisional_only; not calibrated for release"},
        "artifacts": {"checkpoint": str(checkpoint), "onnx": str(onnx_path), "onnxBytes": onnx_path.stat().st_size},
    }
    (args.output / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(args.output), "trainingCounts": label_counts, "testCounts": report["testCounts"], "triageThresholdResults": report["triageThresholdResults"], "onnxBytes": onnx_path.stat().st_size, "status": report["status"]}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
