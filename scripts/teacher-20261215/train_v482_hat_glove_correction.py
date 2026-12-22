"""Train V4.8.2 with the latest user-confirmed hat and glove labels.

The 20261202-142236 PPT sample remains NG for both headwear and gloves.
The two previously confirmed black cleanroom-cap PASS examples remain in the
supplement set. Only the headwear and glove heads are replaced in the runtime
bundle. The V4.8 MobileNet feature extractor and ROI architecture are retained.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path


SCRIPT_DIR = Path(__file__).resolve().parent
TRAINING_ROOT = Path.home() / "Desktop" / "cleanroom-training"
PPT_LABELS = TRAINING_ROOT / "v47" / "ppt-labels.json"
SUPPLEMENT_LABELS = TRAINING_ROOT / "v47" / "supplement-ng.json"
TARGET_PHOTO = "20261202-142236.jpg"
CONFIRMED_BLACK_CAP_PASS = {
    "dd6b32d5-8f85-4e0f-a86a-5e884a251abf.jpg",
    "fb405247-50ea-46ba-9e23-5e0b5cf8aaec.jpg",
}

os.environ["V48_OUTPUT"] = "public/models/precision-v482/heads.json"
os.environ["V48_REPORT_DIR"] = "reports/v482-correction"
os.environ["V48_DEPLOY_ITEMS"] = "頭套,手套"
os.environ["V48_GLOVE_THRESHOLD_OFFSET"] = "0.05"
os.environ.pop("V48_LABEL_OVERRIDES_PATH", None)
sys.path.insert(0, str(SCRIPT_DIR))
import train_v48_resolution as trainer


def main() -> None:
    ppt_rows = json.loads(PPT_LABELS.read_text(encoding="utf-8"))
    matching = [row for row in ppt_rows if row.get("photo") == TARGET_PHOTO]
    if len(matching) != 1:
        raise ValueError(f"Expected one PPT label for {TARGET_PHOTO}, got {len(matching)}")
    expected = matching[0].get("labels", {})
    if expected.get("頭套") != "NG" or expected.get("手套") != "NG":
        raise ValueError(f"PPT ground truth changed for {TARGET_PHOTO}: {expected}")

    supplements = json.loads(SUPPLEMENT_LABELS.read_text(encoding="utf-8"))
    changed = []
    for sample in supplements:
        photo = Path(sample["path"]).name
        if photo in CONFIRMED_BLACK_CAP_PASS:
            old = sample.setdefault("labels", {}).get("頭套")
            if old != "NG":
                raise ValueError(f"Expected prior black-cap label NG for {photo}, got {old!r}")
            sample["labels"]["頭套"] = "PASS"
            changed.append(photo)
    if set(changed) != CONFIRMED_BLACK_CAP_PASS:
        raise ValueError(f"Black-cap PASS examples missing: {sorted(CONFIRMED_BLACK_CAP_PASS - set(changed))}")

    with tempfile.TemporaryDirectory(prefix="cleanroom-v482-") as temp_dir:
        supplemental_path = Path(temp_dir) / "supplement.json"
        supplemental_path.write_text(json.dumps(supplements, ensure_ascii=False), encoding="utf-8")
        trainer.SUPPLEMENT_LABELS = supplemental_path
        trainer.main()

    report_dir = Path(os.environ["V48_REPORT_DIR"])
    correction_record = {
        "version": "V4.8.2",
        "sourcePhoto": TARGET_PHOTO,
        "sourcePpt": matching[0].get("ppt"),
        "sourceSha256": matching[0].get("source_sha256"),
        "latestUserConfirmedLabels": {"頭套": "NG", "手套": "NG"},
        "preservedConfirmedHeadwearPassPhotos": sorted(CONFIRMED_BLACK_CAP_PASS),
        "architectureChanged": False,
    }
    (report_dir / "label-corrections.json").write_text(
        json.dumps(correction_record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
