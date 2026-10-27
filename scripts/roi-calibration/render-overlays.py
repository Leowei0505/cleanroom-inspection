import json
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps


def load_font(size):
    for candidate in [r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\arial.ttf"]:
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            pass
    return ImageFont.load_default()


def main():
    for input_path in map(Path, sys.argv[1:]):
        data = json.loads(input_path.read_text(encoding="utf-8"))
        image = ImageOps.exif_transpose(Image.open(data["sourcePath"])).convert("RGB")
        width, height = image.size
        draw = ImageDraw.Draw(image, "RGBA")
        font = load_font(max(14, round(width / 110)))
        labels = {
            "headBox": "head", "faceMaskBox": "face/mask", "bodyBox": "body",
            "zipperBox": "zipper", "leftGloveBox": "wearer-left glove",
            "rightGloveBox": "wearer-right glove", "leftShoeBox": "wearer-left shoe",
            "rightShoeBox": "wearer-right shoe",
        }
        for target_key, target in data["targets"].items():
            x, y, w, h = target["x"] * width, target["y"] * height, target["width"] * width, target["height"] * height
            draw.rectangle((x, y, x + w, y + h), outline=(255, 65, 65, 255), width=max(2, width // 700))
            draw.text((x + 2, max(0, y - font.size - 1)), f"GT {labels[target_key]}", fill=(255, 90, 90), font=font, stroke_width=2, stroke_fill=(0, 0, 0))
            prediction = data["candidates"].get({
                "headBox": "head", "faceMaskBox": "mask", "bodyBox": "fullSuit", "zipperBox": "zipper",
                "leftGloveBox": "leftHand", "rightGloveBox": "rightHand",
                "leftShoeBox": "leftFootCandidate", "rightShoeBox": "rightFootCandidate",
            }[target_key])
            if prediction:
                x, y, w, h = prediction["x"] * width, prediction["y"] * height, prediction["width"] * width, prediction["height"] * height
                draw.rectangle((x, y, x + w, y + h), outline=(255, 210, 0, 255), width=max(2, width // 800))
                calibrated = data["parameters"].get(target_key, {})
                sx, sy = calibrated.get("scaleX", 1), calibrated.get("scaleY", 1)
                cx, cy = x + w / 2 + calibrated.get("offsetX", 0) * width, y + h / 2 + calibrated.get("offsetY", 0) * height
                cw, ch = w * sx, h * sy
                draw.rectangle((cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2), outline=(30, 230, 220, 255), width=max(2, width // 700))
        draw.rectangle((8, 8, min(width - 8, 360), 85), fill=(0, 0, 0, 170))
        draw.text((16, 14), f"{data['id']}  red=manual GT  yellow=base ROI  cyan=calibrated", fill="white", font=load_font(max(14, round(width / 100))))
        output_path = Path(data["outputPath"])
        image.save(output_path, quality=92)
        print(output_path)


if __name__ == "__main__":
    main()
