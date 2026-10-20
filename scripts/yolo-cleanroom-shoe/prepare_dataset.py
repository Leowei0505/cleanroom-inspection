"""Prepare an external, manifest-checked YOLO dataset; source photos stay outside the app."""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path


CLASS_NAMES = ["Gloves", "Vest", "goggles", "helmet", "mask", "cleanroom_shoe"]
TARGET_CLASS_ID = 5


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-manifest", type=Path, default=Path.home() / "Desktop/cleanroom-training/cleanroom-shoe-poc-v2/manifest.json")
    parser.add_argument("--output", type=Path, default=Path.home() / "Desktop/cleanroom-training/cleanroom-shoe-yolo-v2")
    args = parser.parse_args()
    source_manifest = args.source_manifest.resolve()
    output = args.output.resolve()
    if output.exists():
        raise SystemExit(f"Output already exists; refusing to overwrite: {output}")
    manifest = json.loads(source_manifest.read_text(encoding="utf-8"))
    samples = manifest.get("samples")
    if not isinstance(samples, list) or not samples:
        raise SystemExit("Source manifest has no samples.")

    prepared = []
    for row in samples:
        split = row.get("split")
        evidence = row.get("itemLabelEvidence")
        if split == "train":
            if evidence not in {"CONFIRMED_PASS", "CONFIRMED_NG"}:
                raise SystemExit(f"Unconfirmed label cannot be trained: {row.get('sampleId')}")
            destination_split = "train"
        elif split == "regression_holdout_not_blind" and evidence == "CONFIRMED_NG":
            destination_split = "known-ng"
        else:
            raise SystemExit(f"Unsupported or unsafe split in source manifest: {row.get('sampleId')} {split} {evidence}")

        source = Path(row["sourcePath"])
        image_name = f"{row['sampleId']}{source.suffix.lower()}"
        image_dir = output / "images" / destination_split
        label_dir = output / "labels" / destination_split
        image_dir.mkdir(parents=True, exist_ok=True)
        label_dir.mkdir(parents=True, exist_ok=True)
        if not source.is_file():
            raise SystemExit(f"Missing source image: {source}")
        shutil.copy2(source, image_dir / image_name)
        source_label = source_manifest.parent / row["labelPath"]
        if not source_label.is_file():
            raise SystemExit(f"Missing reviewed YOLO label file: {source_label}")
        lines = []
        for line in source_label.read_text(encoding="utf-8").splitlines():
            fields = line.split()
            if len(fields) != 5 or fields[0] != "0":
                raise SystemExit(f"Expected reviewed single-class source labels: {source_label}")
            lines.append(" ".join([str(TARGET_CLASS_ID), *fields[1:]]))
        if evidence == "CONFIRMED_PASS" and not lines:
            raise SystemExit(f"Confirmed PASS sample has no shoe boxes: {row['sampleId']}")
        if evidence == "CONFIRMED_NG" and lines:
            raise SystemExit(f"Confirmed ordinary-footwear NG sample must have no target boxes: {row['sampleId']}")
        label_path = label_dir / f"{Path(image_name).stem}.txt"
        label_path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        prepared.append({
            **row,
            "datasetImage": (Path("images") / destination_split / image_name).as_posix(),
            "datasetLabel": (Path("labels") / destination_split / label_path.name).as_posix(),
            "datasetSplit": destination_split,
            "classId": TARGET_CLASS_ID,
            "className": "cleanroom_shoe",
            "targetBoxes": len(lines),
        })

    names_yaml = "\n".join(f"  {index}: {name}" for index, name in enumerate(CLASS_NAMES))
    (output / "dataset.yaml").write_text(
        f'path: "{output.as_posix()}"\ntrain: images/train\nval: images/known-ng\nnames:\n{names_yaml}\n',
        encoding="utf-8",
    )
    report = {
        "schemaVersion": 2,
        "target": {"classId": TARGET_CLASS_ID, "className": "cleanroom_shoe"},
        "classes": CLASS_NAMES,
        "headStrategy": "preserve teacher six-class tensor shape; repurpose class 5 as cleanroom_shoe",
        "validation": "known-negative-only; no independent PASS validation or test source exists",
        "sourceManifest": str(source_manifest),
        "samples": prepared,
        "sourceGroupsBySplit": {
            split: sorted({row["sourceGroup"] for row in prepared if row["datasetSplit"] == split})
            for split in ("train", "known-ng")
        },
    }
    (output / "manifest.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "output": str(output),
        "samples": len(prepared),
        "trainImages": sum(row["datasetSplit"] == "train" for row in prepared),
        "knownNgImages": sum(row["datasetSplit"] == "known-ng" for row in prepared),
        "confirmedPassImages": sum(row["datasetSplit"] == "train" and row["itemLabelEvidence"] == "CONFIRMED_PASS" for row in prepared),
        "confirmedNgTrainingImages": sum(row["datasetSplit"] == "train" and row["itemLabelEvidence"] == "CONFIRMED_NG" for row in prepared),
        "passSourceGroups": sorted({row["sourceGroup"] for row in prepared if row["itemLabelEvidence"] == "CONFIRMED_PASS"}),
        "independentPassTestAvailable": False,
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
