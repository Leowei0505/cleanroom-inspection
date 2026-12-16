"""Train review candidates with capture-group holdouts and PPT labels.

Shirt labels are whole-garment proxies. They do not establish which
individual closure region is defective.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid, tally


def features_for_crop(session, path, output, region):
    with Image.open(path) as image:
        w, h = image.size
        boxes = [(0, 0, 1, 1), (.08, .04, .92, .93)] if region == 'mask' else [
            (.17, 0, .83, .46), (.30, .27, .70, .82), (.32, .12, .68, .93)]
        vectors = []
        for i, box in enumerate(boxes):
            crop = output / f'{i}.jpg'
            image.crop(tuple(round(v * s) for v, s in zip(box, (w, h, w, h)))).save(crop, quality=97)
            vectors.append(embedding(session, crop))
    return vectors


def evaluate(x, y, splits, groups, penalties):
    train, val, test = (splits == s for s in ('train', 'validation', 'test'))
    if len(set(y[train])) < 2:
        return {'status': 'insufficient_training_labels'}, None
    choices = []
    for penalty in penalties:
        scores, labels = [], []
        for group in sorted(set(groups[train])):
            held, rest = train & (groups == group), train & (groups != group)
            params = fit(x[rest], y[rest], penalty, np.zeros(x.shape[1]+1))
            if params is None:
                continue
            scores.extend(sigmoid(x[held] @ params[:-1] + params[-1]).tolist())
            labels.extend(y[held].tolist())
        scores, labels = np.asarray(scores), np.asarray(labels)
        if len(set(labels)) < 2:
            continue
        params = fit(x[train], y[train], penalty, np.zeros(x.shape[1]+1))
        val_scores = sigmoid(x[val] @ params[:-1] + params[-1])
        thresholds = [0., 1., *scores.tolist(), *np.nextafter(scores, 1).tolist()]
        for threshold in thresholds:
            m = tally(scores, labels, threshold)
            v = tally(val_scores, y[val], threshold)
            # Prefer fewer false passes, then more correct passes. Avoid a
            # threshold that rejects every validation PASS.
            if v['passCorrect'] < .85 * sum(y[val] == 1):
                continue
            objective = (m['passCorrect']/max(1, sum(labels == 1))
                         + m['ngCorrect']/max(1, sum(labels == 0))
                         - m['ngAccepted']/max(1, sum(labels == 0)))
            choices.append((objective, -m['ngAccepted'], v['passCorrect'], -penalty,
                            threshold, params, m, v))
    if not choices:
        params = fit(x[train], y[train], .01, np.zeros(x.shape[1]+1))
        return {'status': 'insufficient_validation_labels', 'threshold': .5,
                'thresholdSource': 'uncalibrated_fixed_for_review_only',
                'test': tally(sigmoid(x[test] @ params[:-1]+params[-1]), y[test], .5)}, {
                    'weights': params[:-1].tolist(), 'bias': float(params[-1]), 'passThreshold': .5}
    _, _, _, _, threshold, params, holdout, validation = max(choices, key=lambda c: c[:4])
    report = {'status': 'candidate_only', 'threshold': float(threshold),
              'groupHoldout': holdout, 'validation': validation,
              'test': tally(sigmoid(x[test] @ params[:-1]+params[-1]), y[test], threshold)}
    return report, {'weights': params[:-1].tolist(), 'bias': float(params[-1]), 'passThreshold': float(threshold)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    root = Path.home() / 'Desktop/無塵一新版本'
    manifest = json.loads((Path.home() / 'Downloads/cleanroom-2026-12-15-labeled-split/manifest.json').read_text(encoding='utf8'))
    meta = {r['photo']: r for r in manifest['photos']}
    rows = json.loads((root / '裁切索引.json').read_text(encoding='utf8'))
    shirt_root = root / '衣襟樣式與分區重裁-v1'
    shirt_rows = json.loads((shirt_root / 'manifest.json').read_text(encoding='utf8'))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(FEATURE_MODEL), sess_options=options, providers=['CPUExecutionProvider'])
    report = {}
    for region in ('mask', 'shirt'):
        if region == 'mask':
            selected = [r for r in rows if r['region'] == 'mask' and meta[r['source']]['personCount'] == 1]
        else:
            selected = [r for r in shirt_rows if r['closureStyle'] == 'SHIRT'
                        and (r['pptSuitLabel'] == 'PASS' or r['necklineDefect'] != 'UNREVIEWED'
                             or r['upperClosureDefect'] != 'UNREVIEWED')]
        vectors = []
        for i, row in enumerate(selected):
            folder = args.output / 'temporary-crops' / region / str(i)
            folder.mkdir(parents=True, exist_ok=True)
            if region == 'mask':
                vectors.append(features_for_crop(session, root / row['file'], folder, region))
            else:
                vectors.append([embedding(session, shirt_root / row['crops'][part])
                                for part in ('neckline', 'upper_closure', 'lower_closure')])
        vectors = np.asarray(vectors, dtype=float)
        y = np.array([(r['photoLabel'] if region == 'mask' else r['pptSuitLabel']) == 'PASS' for r in selected], dtype=float)
        splits = np.array(['train' if meta[r['source']]['captureGroup'] == 'batch-11' and region == 'mask'
                           else r['split'] for r in selected])
        groups = np.array([meta[r['source']]['captureGroup'] for r in selected])
        if any(set(groups[splits == a]) & set(groups[splits == b])
               for a, b in [('train', 'validation'), ('train', 'test'), ('validation', 'test')]):
            raise ValueError('Capture group overlap')
        x = vectors.mean(axis=1)
        x /= np.linalg.norm(x, axis=1, keepdims=True)
        result, model = evaluate(x, y, splits, groups, (.0001, .001, .01))
        result['counts'] = {s: {'PASS': int(sum(y[splits == s] == 1)), 'NG': int(sum(y[splits == s] == 0))}
                            for s in ('train', 'validation', 'test')}
        result['labelScope'] = 'PPT photo mask' if region == 'mask' else 'whole garment proxy, visually selected shirt style'
        if region == 'mask':
            baseline = json.loads((Path(__file__).resolve().parents[2] /
                                   'src/assets/models/teacher-regions-v1/mask-candidate.json').read_text(encoding='utf8'))
            original = vectors[:, 0, :]
            old_scores = sigmoid(original @ np.array(baseline['weights']) + baseline['bias'])
            result['baselineSameTest'] = tally(old_scores[splits == 'test'], y[splits == 'test'], baseline['passThreshold'])
        report[region] = result
        if model:
            model.update({'region': region, 'featureDimension': 576, 'featurePolicy': 'normalized_mean_of_crops',
                          'deploymentStatus': 'candidate_only'})
            (args.output / f'{region}-candidate.json').write_text(json.dumps(model), encoding='utf8')
    (args.output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()
