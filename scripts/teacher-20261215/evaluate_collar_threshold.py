"""Evaluate the deployed collar head on single-person PPT photos.

Rebuild the browser's collar geometry from Pose landmarks. Threshold selection
uses validation groups only. Whole-suit PASS and explicit collar notes are
provisional collar labels.
"""
import argparse
import json
from pathlib import Path

import mediapipe as mp
import numpy as np
import onnxruntime as ort
from mediapipe.tasks import python
from mediapipe.tasks.python import vision
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
MEAN = np.array([.485, .456, .406], dtype=np.float32)
STD = np.array([.229, .224, .225], dtype=np.float32)


def preprocess(image):
    scale = min(224 / image.width, 224 / image.height)
    size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
    canvas = Image.new('RGB', (224, 224), (127, 127, 127))
    canvas.paste(image.resize(size, Image.Resampling.BILINEAR), ((224-size[0])//2, (224-size[1])//2))
    pixels = np.asarray(canvas, dtype=np.float32) / 255
    return ((pixels - MEAN) / STD).transpose(2, 0, 1)[None]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root = Path.home() / 'Desktop/無塵一新版本'
    rows = json.loads((root / '衣型與部位重裁-v2/index.json').read_text(encoding='utf8'))
    options = vision.PoseLandmarkerOptions(base_options=python.BaseOptions(
        model_asset_path=str(ROOT / 'public/models/pose_landmarker_lite.task')),
        running_mode=vision.RunningMode.IMAGE, num_poses=4)
    session_options = ort.SessionOptions()
    session_options.intra_op_num_threads = 2
    model = ort.InferenceSession(str(ROOT / 'public/models/cleanroom-garment-resnet18-v2.onnx'),
                                 sess_options=session_options, providers=['CPUExecutionProvider'])
    results, skipped = [], []
    with vision.PoseLandmarker.create_from_options(options) as detector:
        for row in rows:
            label = 'PASS' if row['suitLabel'] == 'PASS' else 'NG' if '領口敞開' in row['note'] else None
            if not label:
                continue
            with Image.open(root / '原始照片' / row['source']) as source:
                image = ImageOps.exif_transpose(source).convert('RGB')
            small = image.copy()
            small.thumbnail((1024, 1024))
            poses = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.asarray(small))).pose_landmarks
            if len(poses) != 1 or any((poses[0][i].visibility or 0) < .5 for i in (0, 11, 12)):
                skipped.append(row['source'])
                continue
            nose, left, right = (poses[0][i] for i in (0, 11, 12))
            w, h = image.size
            span = np.hypot((left.x-right.x)*w, (left.y-right.y)*h)
            cx, cy = (left.x+right.x)*w/2, (left.y+right.y)*h/2
            top, bottom = max(nose.y*h+span*.035, cy-span*.06), cy+span*.1
            box = (max(0, int(cx-span*.32)), max(0, int(top)),
                   min(w, int(cx+span*.32)), min(h, int(bottom)))
            if box[2]-box[0] < 8 or box[3]-box[1] < 8:
                skipped.append(row['source'])
                continue
            logits = model.run(['collar_logits'], {model.get_inputs()[0].name: preprocess(image.crop(box))})[0].reshape(-1)
            score = float(1 / (1 + np.exp(np.clip(logits[0]-logits[1], -40, 40))))
            results.append({'source': row['source'], 'group': row['group'], 'split': row['split'],
                            'label': label, 'score': score})
    def metrics(split, threshold):
        selected = [r for r in results if r['split'] == split]
        return {'passCorrect': sum(r['label'] == 'PASS' and r['score'] >= threshold for r in selected),
                'passRejected': sum(r['label'] == 'PASS' and r['score'] < threshold for r in selected),
                'ngCorrect': sum(r['label'] == 'NG' and r['score'] < threshold for r in selected),
                'ngAccepted': sum(r['label'] == 'NG' and r['score'] >= threshold for r in selected)}
    validation = [r['score'] for r in results if r['split'] == 'validation']
    thresholds = [0., .99, 1., *validation, *[float(np.nextafter(s, 1)) for s in validation]]
    def objective(t):
        m = metrics('validation', t)
        return (-m['ngAccepted'], m['passCorrect'])
    threshold = max(thresholds, key=objective)
    report = {'candidateThreshold': threshold, 'baselineThreshold': .99,
              'validation': metrics('validation', threshold), 'baselineValidation': metrics('validation', .99),
              'test': metrics('test', threshold),
              'baselineTest': metrics('test', .99), 'skipped': skipped, 'predictions': results,
              'limitation': 'PPT labels are provisional and the test groups were previously explored.'}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
    print(json.dumps({k: v for k, v in report.items() if k not in ('predictions', 'skipped')}))


if __name__ == '__main__':
    main()
