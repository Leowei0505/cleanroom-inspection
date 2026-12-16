"""Compare crop variants using capture groups and a fixed held out split."""
import argparse
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid, tally


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path.home() / 'Desktop/無塵一新版本')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    rows = json.loads((args.root / '裁切索引.json').read_text(encoding='utf8'))
    manifest = json.loads((Path.home() / 'Downloads/cleanroom-2026-12-15-labeled-split/manifest.json').read_text(encoding='utf8'))
    groups = {r['photo']: r['captureGroup'] for r in manifest['photos']}
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(FEATURE_MODEL), sess_options=options, providers=['CPUExecutionProvider'])
    report = {}
    for region in ('hood', 'mask'):
        selected = [r for r in rows if r['region'] == region]
        y = np.array([r['photoLabel'] == 'PASS' for r in selected], dtype=float)
        splits = np.array(['train' if groups[r['source']] == 'batch-11' else r['split'] for r in selected])
        batches = np.array([groups[r['source']] for r in selected])
        train, validation, test = (splits == s for s in ('train', 'validation', 'test'))
        candidates = []
        for name, bounds in [('original', (0, 0, 1, 1)), ('tight', (.1, .08, .9, .88))]:
            crop_dir = args.output / region / name
            crop_dir.mkdir(parents=True, exist_ok=True)
            features = []
            for index, row in enumerate(selected):
                path = args.root / row['file']
                if name != 'original':
                    with Image.open(path) as image:
                        w, h = image.size
                        box = tuple(round(v * scale) for v, scale in zip(bounds, (w, h, w, h)))
                        path = crop_dir / f'{index}.jpg'
                        image.crop(box).save(path, quality=97)
                features.append(embedding(session, path))
            x = np.stack(features).astype(float)
            params = fit(x[train], y[train], .001, np.zeros(577))
            held_scores, held_labels = [], []
            for batch in sorted(set(batches[train])):
                held = train & (batches == batch)
                rest = train & (batches != batch)
                if len(set(y[rest])) < 2:
                    continue
                fitted = fit(x[rest], y[rest], .001, np.zeros(577))
                held_scores.extend(sigmoid(x[held] @ fitted[:-1] + fitted[-1]).tolist())
                held_labels.extend(y[held].tolist())
            scores = np.array(held_scores)
            labels = np.array(held_labels)
            validation_scores = sigmoid(x[validation] @ params[:-1] + params[-1])
            thresholds = [0., 1., *scores.tolist(), *np.nextafter(scores, 1).tolist()]
            def objective(t):
                m = tally(scores, labels, t)
                return (m['passCorrect'] / max(1, sum(labels == 1))
                        + m['ngCorrect'] / max(1, sum(labels == 0))
                        - .5 * m['ngAccepted'] / max(1, sum(labels == 0)))
            if region == 'mask':
                thresholds = [t for t in thresholds if sum(validation_scores >= t) >= .9 * len(validation_scores)]
            threshold = max(thresholds, key=objective)
            candidates.append((objective(threshold), name, bounds, params, threshold, x,
                               tally(validation_scores, y[validation], threshold), tally(scores, labels, threshold)))
        best = max(candidates, key=lambda c: c[0])
        _, name, bounds, params, threshold, x, val_metrics, _ = best
        report[region] = {'selectedCrop': name, 'boundsWithinTrainingCrop': bounds,
                          'validation': val_metrics, 'test': tally(sigmoid(x[test] @ params[:-1] + params[-1]), y[test], threshold),
                          'threshold': float(threshold),
                          'groupHoldout': best[7],
                          'validationCandidates': {c[1]: c[6] for c in candidates}}
        artifact = {'region': region, 'featureDimension': 576, 'weights': params[:-1].tolist(),
                    'bias': float(params[-1]), 'passThreshold': float(threshold), 'cropVariant': name}
        (args.output / f'{region}-candidate.json').write_text(json.dumps(artifact), encoding='utf8')
    (args.output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
