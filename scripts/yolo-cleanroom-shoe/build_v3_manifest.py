"""Extend the reviewed shoe dataset with user-confirmed non-target cleanroom footwear."""

from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

from PIL import Image


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    root = Path.home() / "Desktop/cleanroom-training"
    source_manifest_path = root / "cleanroom-shoe-poc-v2/manifest.json"
    shoe_dir = Path.home() / "Desktop/shoes"
    output_dir = root / "cleanroom-shoe-poc-v3"
    if output_dir.exists():
        raise SystemExit(f"Output exists; refusing to overwrite: {output_dir}")
    base = json.loads(source_manifest_path.read_text(encoding="utf-8"))
    samples = list(base["samples"])
    seen_hashes = {row.get("sha256") for row in samples if row.get("sha256")}
    label_dir = output_dir / "labels/other-cleanroom-footwear"
    label_dir.mkdir(parents=True)
    for row in samples:
        if row.get("labelPath"):
            label_source = source_manifest_path.parent / row["labelPath"]
            label_target = output_dir / row["labelPath"]
            label_target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(label_source, label_target)
    for image_path in sorted(shoe_dir.glob("*")):
        if image_path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
            continue
        digest = sha256(image_path)
        if digest in seen_hashes:
            continue
        sample_id = image_path.stem
        with Image.open(image_path) as image:
            width, height = image.size
        label_path = label_dir / f"{sample_id}.txt"
        label_path.write_text("", encoding="utf-8")
        samples.append({
            "sampleId": f"other-{sample_id}",
            "sourcePath": str(image_path.resolve()),
            "labelPath": label_path.relative_to(output_dir).as_posix(),
            "sourceGroup": "hytech-cleanroom-footwear-catalog-series",
            "shoeVariantGroup": "visual-catalog-series; variants not independently source-verified",
            "itemLabelEvidence": "CONFIRMED_NG",
            "labelEvidence": "User confirms these are other cleanroom footwear styles and not the exact vendor PASS shoe type.",
            "split": "train",
            "imageWidth": width,
            "imageHeight": height,
            "sha256": digest,
            "sourceBytes": image_path.stat().st_size,
            "targetBoxes": 0,
            "trainingUse": "user-approved-local-experiment; original publisher/license terms not independently verified; do not redistribute source images",
        })
        seen_hashes.add(digest)

    report = {
        "schemaVersion": 2,
        "modelTarget": "cleanroom_shoe",
        "targetDefinition": "Only the exact footwear type shown in manufacturer-confirmed PASS references is the target class; other cleanroom footwear is non-target.",
        "classes": {"0": "cleanroom_shoe"},
        "validationPerformed": False,
        "reasonValidationNotPerformed": "There is one confirmed PASS source group and the added negative catalog is a single source group.",
        "sourceManifest": str(source_manifest_path),
        "samples": samples,
        "sourceGroupsBySplit": {
            split: sorted({row["sourceGroup"] for row in samples if row.get("split") == split})
            for split in ("train", "regression_holdout_not_blind")
        },
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "manifest.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    counts = {label: sum(row["itemLabelEvidence"] == label and row["split"] == "train" for row in samples) for label in ("CONFIRMED_PASS", "CONFIRMED_NG")}
    print(json.dumps({"manifest": str(output_dir / "manifest.json"), "samples": len(samples), "trainingCounts": counts, "addedImages": sum(row.get("sourceGroup") == "hytech-cleanroom-footwear-catalog-series" for row in samples), "validationPerformed": False}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
