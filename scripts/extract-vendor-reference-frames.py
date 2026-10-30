#!/usr/bin/env python3
"""Extract a reviewable, compact set of candidate frames from the vendor video.

Development-only helper. It never copies frames into public/ and never marks a
view as front automatically. Review metadata.json and set view/selected by hand.
Requires: pip install imageio-ffmpeg numpy Pillow
"""

from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageDraw, ImageFont


def laplacian_variance(rgb: np.ndarray) -> float:
    """OpenCV-compatible 4-neighbour Laplacian variance on a small grayscale image."""
    image = Image.fromarray(rgb, "RGB").convert("L").resize((160, 160), Image.Resampling.LANCZOS)
    values = np.asarray(image, dtype=np.float32)
    laplacian = (
        values[1:-1, :-2] + values[1:-1, 2:]
        + values[:-2, 1:-1] + values[2:, 1:-1]
        - 4 * values[1:-1, 1:-1]
    )
    return float(laplacian.var())


def thumbnail_gray(rgb: np.ndarray) -> np.ndarray:
    image = Image.fromarray(rgb, "RGB").convert("L").resize((48, 48), Image.Resampling.BILINEAR)
    return np.asarray(image, dtype=np.float32)


def frame_time(index: int, fps: float) -> float:
    return index / fps if fps > 0 else 0.0


def build_contact_sheet(rows: list[dict], output: Path) -> None:
    cards = [row for row in rows if row.get("image_file")]
    columns = 4
    card_width, card_height = 210, 335
    rows_count = max(1, math.ceil(len(cards) / columns))
    sheet = Image.new("RGB", (columns * card_width, rows_count * card_height), "#20252b")
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("arial.ttf", 14)
    except OSError:
        font = ImageFont.load_default()
    for index, item in enumerate(cards):
        image = Image.open(output.parent / item["image_file"]).convert("RGB")
        image.thumbnail((190, 285), Image.Resampling.LANCZOS)
        x = (index % columns) * card_width + 10
        y = (index // columns) * card_height + 8
        sheet.paste(image, (x + (190 - image.width) // 2, y))
        rejection = item.get("rejection_reason") or "review"
        label = f"{item['frame_id']}  {item['timestamp_seconds']:.2f}s"
        draw.text((x, y + 290), label, fill="white", font=font)
        draw.text((x, y + 310), f"sharp {item['sharpness_score']:.1f} · {rejection}", fill="#d8e1ea", font=font)
    sheet.save(output, quality=88)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    archive_root = Path(os.environ.get("CLEANROOM_ARCHIVE_DIR", Path.home() / "Desktop/cleanroom-archive/phase5-evidence"))
    parser.add_argument("video", nargs="?", default=archive_root / "reference-sources/vendor_pass_360.mp4", type=Path)
    parser.add_argument("--output", type=Path, default=archive_root / "reference-sources/vendor_pass_360_frames")
    parser.add_argument("--interval", type=float, default=0.25, help="Sampling interval in seconds (default: 0.25)")
    parser.add_argument("--min-sharpness", type=float, default=18.0, help="Reject below this Laplacian variance; adjust after reviewing the contact sheet")
    parser.add_argument("--duplicate-distance", type=float, default=4.0, help="Reject consecutive sampled frames below this mean gray difference")
    args = parser.parse_args()

    video = args.video.resolve()
    if not video.is_file():
        raise SystemExit(f"影片不存在：{video}")
    if args.interval <= 0:
        raise SystemExit("--interval 必須大於 0")

    args.output.mkdir(parents=True, exist_ok=True)
    metadata = None
    rows: list[dict] = []
    previous_kept_gray = None
    every_n = 1
    frame_index = 0
    sample_number = 0
    reader = imageio_ffmpeg.read_frames(str(video), pix_fmt="rgb24")
    try:
        metadata = next(reader)
        fps = float(metadata.get("fps") or 0)
        width, height = metadata.get("size") or metadata.get("source_size")
        if fps <= 0 or not width or not height:
            raise RuntimeError(f"無法取得有效影片 FPS/解析度：{metadata}")
        every_n = max(1, round(fps * args.interval))
        for raw in reader:
            if frame_index % every_n == 0:
                timestamp = frame_time(frame_index, fps)
                rgb = np.frombuffer(raw, dtype=np.uint8).reshape((height, width, 3)).copy()
                sharpness = laplacian_variance(rgb)
                current_gray = thumbnail_gray(rgb)
                duplicate_distance = None if previous_kept_gray is None else float(np.abs(current_gray - previous_kept_gray).mean())
                rejection = None
                if sharpness < args.min_sharpness:
                    rejection = "blur_below_threshold"
                elif duplicate_distance is not None and duplicate_distance < args.duplicate_distance:
                    rejection = "near_duplicate"

                frame_id = f"vendor360_{sample_number:03d}"
                filename = f"{frame_id}_{timestamp:06.3f}s.jpg"
                Image.fromarray(rgb, "RGB").save(args.output / filename, quality=94, optimize=True)
                rows.append({
                    "frame_id": frame_id,
                    "source_video": video.name,
                    "timestamp_seconds": round(timestamp, 3),
                    "view": "unknown",
                    "image_file": filename,
                    "image_width": int(width),
                    "image_height": int(height),
                    "sharpness_score": round(sharpness, 3),
                    "duplicate_distance_from_previous_kept": None if duplicate_distance is None else round(duplicate_distance, 3),
                    "pose_status": "not_run",
                    "selected": False,
                    "rejection_reason": rejection,
                })
                sample_number += 1
                if rejection is None:
                    previous_kept_gray = current_gray
            frame_index += 1
    finally:
        reader.close()

    duration = float(metadata.get("duration") or (frame_index / fps))
    info = {
        "schema_version": 1,
        "source_video": video.name,
        "video_path_at_extraction": str(video),
        "duration_seconds": round(duration, 3),
        "fps": round(fps, 3),
        "image_width": int(width),
        "image_height": int(height),
        "rotation_degrees": int(metadata.get("rotate") or 0),
        "sample_interval_seconds": args.interval,
        "sample_every_n_frames": every_n,
        "minimum_sharpness": args.min_sharpness,
        "duplicate_distance_threshold": args.duplicate_distance,
        "candidate_count": len(rows),
        "candidate_usable_count": sum(not row["rejection_reason"] for row in rows),
        "front_count": 0,
        "left_side_count": 0,
        "right_side_count": 0,
        "back_count": 0,
        "unknown_count": len(rows),
        "review_instructions": "Open contact-sheet.jpg. Manually set view to front/left_side/right_side/back/unknown and selected=true only for clear frames; leave uncertain angles unknown. Never infer front from time alone.",
        "frames": rows,
    }
    index_path = args.output / "metadata.json"
    index_path.write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")
    build_contact_sheet(rows, args.output / "contact-sheet.jpg")
    print(json.dumps({key: info[key] for key in ("source_video", "duration_seconds", "fps", "image_width", "image_height", "candidate_count", "candidate_usable_count")}, ensure_ascii=False, indent=2))
    print(f"候選影格與 metadata：{args.output.resolve()}")
    print("所有角度初始標為 unknown，請先查看 contact-sheet.jpg 並人工確認。")


if __name__ == "__main__":
    main()
