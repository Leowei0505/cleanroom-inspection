"""Train experimental part classifiers from PPT labels and person-box crops."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from scipy.optimize import minimize

ROOT = Path(__file__).resolve().parents[2]
PARTS = ("hood", "mask", "gloves", "shoes", "suit")
# Relative to the person box. These are proposed crops, not manual ROI annotations.
REGIONS = {"hood": [(0.30, -0.035, 0.70, 0.215)],
           "mask": [(0.34, 0.075, 0.66, 0.22)],
           "gloves": [(-0.10, 0.49, 0.24, 0.76), (0.76, 0.49, 1.10, 0.76)],
           "shoes": [(0.14, 0.81, 0.51, 1.03), (0.49, 0.81, 0.86, 1.03)],
           "suit": [(0.12, 0.20, 0.88, 0.78)]}
MEAN = np.array([.485, .456, .406], dtype=np.float32)
STD = np.array([.229, .224, .225], dtype=np.float32)


def sigmoid(x):
    return 1 / (1 + np.exp(-np.clip(x, -40, 40)))


def fit(x, y, penalty, prior):
    counts = np.bincount(y.astype(int), minlength=2)
    if min(counts) == 0:
        return None
    weights = np.where(y == 1, .5 / counts[1], .5 / counts[0])
    def objective(p):
        z = x @ p[:-1] + p[-1]
        delta = p[:-1] - prior[:-1]
        loss = np.sum(weights * (np.logaddexp(0, z) - y * z)) + penalty * (delta @ delta) / 2
        residual = weights * (sigmoid(z) - y)
        return loss, np.r_[x.T @ residual + penalty * delta, residual.sum()]
    result = minimize(objective, prior.copy(), jac=True, method="L-BFGS-B", options={"maxiter": 500})
    if not result.success:
        raise RuntimeError(result.message)
    return result.x


def metrics(scores, labels, threshold):
    pred = scores >= threshold
    return {"passCorrect": int(np.sum(pred & (labels == 1))),
            "passRejected": int(np.sum(~pred & (labels == 1))),
            "ngCorrect": int(np.sum(~pred & (labels == 0))),
            "ngAccepted": int(np.sum(pred & (labels == 0)))}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", required=True, type=Path)
    parser.add_argument("--sidecars", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    manifest = json.loads((args.dataset / "manifest.json").read_text(encoding="utf-8"))
    args.output.mkdir(parents=True, exist_ok=True)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(ROOT / "public/models/mobilenetv3-small-imagenet1k-v1-features.onnx"),
                                   sess_options=options, providers=["CPUExecutionProvider"])
    rows = {part: [] for part in PARTS}
    excluded = []
    for record in manifest["photos"]:
        name = record["photo"]
        photo = args.dataset / record["split"] / "images" / name
        if hashlib.sha256(photo.read_bytes()).hexdigest() != record["sha256"]:
            raise ValueError(f"Hash mismatch: {name}")
        sidecar = json.loads((args.sidecars / Path(name).with_suffix(".json")).read_text(encoding="utf-8"))
        boxes = [e for e in sidecar.get("evidence", []) if e.get("label") == "person"]
        if record["personCount"] != 1 or len(boxes) != 1:
            excluded.append(name)
            continue
        with Image.open(photo) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
        box = boxes[0]
        x, y = box["left"], box["top"]
        w, h = box["right"] - x, box["bottom"] - y
        for part in PARTS:
            features = []
            for index, (left, top, right, bottom) in enumerate(REGIONS[part]):
                bounds = (max(0, round((x + left*w)*image.width)), max(0, round((y + top*h)*image.height)),
                          min(image.width, round((x + right*w)*image.width)), min(image.height, round((y + bottom*h)*image.height)))
                crop = image.crop(bounds)
                if min(crop.size) < 8:
                    raise ValueError(f"Invalid crop {name} {part}")
                folder = args.output / "crops" / record["split"] / part
                folder.mkdir(parents=True, exist_ok=True)
                crop.save(folder / f"{Path(name).stem}-{index}.jpg", quality=95)
                scale = min(128/crop.width, 128/crop.height)
                resized = crop.resize((max(1, round(crop.width*scale)), max(1, round(crop.height*scale))), Image.Resampling.BILINEAR)
                canvas = Image.new("RGB", (128, 128), (127, 127, 127))
                canvas.paste(resized, ((128-resized.width)//2, (128-resized.height)//2))
                pixels = np.asarray(canvas.resize((224, 224), Image.Resampling.BILINEAR), dtype=np.float32)/255
                tensor = ((pixels-MEAN)/STD).transpose(2, 0, 1)[None]
                vector = session.run(None, {session.get_inputs()[0].name: tensor})[0].reshape(-1)
                features.append(vector / max(float(np.linalg.norm(vector)), 1e-12))
            # Aggregate both proposed crops to retain the photo-level label.
            rows[part].append((np.mean(features, axis=0), int(record["manualLabels"][part] == "PASS"), record["split"], name))
    report = {"excludedPhotos": excluded, "cropPolicy": "approximate relative person boxes", "parts": {}}
    for part, entries in rows.items():
        x = np.asarray([e[0] for e in entries], dtype=np.float64)
        y = np.asarray([e[1] for e in entries])
        split = np.asarray([e[2] for e in entries])
        train, val, test = (split == s for s in ("train", "validation", "test"))
        prior = np.zeros(577)
        # Reuse the existing mouth head when its feature representation matches.
        if part == "mask":
            base = json.loads((ROOT / "public/models/mask-mouth-coverage-v1.json").read_text(encoding="utf-8"))
            prior = np.r_[base["weights"], base["bias"]]
        choices = []
        for penalty in (.0001, .001, .01, .1):
            p = fit(x[train], y[train], penalty, prior)
            if p is None:
                continue
            scores = sigmoid(x[val] @ p[:-1] + p[-1])
            for threshold in [0., 1.] + scores.tolist() + [float(np.nextafter(v, 1)) for v in scores]:
                m = metrics(scores, y[val], threshold)
                objective = m["passCorrect"]/max(1, int(np.sum(y[val] == 1))) + m["ngCorrect"]/max(1, int(np.sum(y[val] == 0))) - .5*m["ngAccepted"]/max(1, int(np.sum(y[val] == 0)))
                choices.append((objective, -m["ngAccepted"], m["passCorrect"], -penalty, threshold, p, m))
        if not choices:
            report["parts"][part] = {"status": "missing training class"}
            continue
        _, _, _, penalty, threshold, p, validation = max(choices, key=lambda c: c[:4])
        result = {"threshold": float(threshold), "penalty": -penalty, "validation": validation,
                  "test": metrics(sigmoid(x[test] @ p[:-1] + p[-1]), y[test], threshold),
                  "counts": {s: {"PASS": int(np.sum((split == s) & (y == 1))), "NG": int(np.sum((split == s) & (y == 0)))} for s in ("train", "validation", "test")}}
        report["parts"][part] = result
        model = {"part": part, "weights": p[:-1].tolist(), "bias": float(p[-1]), "threshold": float(threshold), "experimental": True}
        (args.output / f"{part}-candidate.json").write_text(json.dumps(model), encoding="utf-8")
    (args.output / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report["parts"], indent=2))


if __name__ == "__main__":
    main()
