"""Evaluate a style candidate with the existing group split.

The small, visually reviewed subset is insufficient for a production classifier.
This report checks whether the proposed neckline crop separates the two styles.
"""
import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np
import onnxruntime as ort

from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', type=Path, required=True)
    args = parser.parse_args()
    rows = json.loads((args.folder / 'manifest.json').read_text(encoding='utf-8'))
    selected = [r for r in rows if r['closureStyle'] in ('SHIRT', 'ADHESIVE') and 'neckline' in r['crops']]
    groups = {split: {r['captureGroup'] for r in selected if r['split'] == split}
              for split in ('train', 'validation', 'test')}
    if any(groups[a] & groups[b] for a, b in [('train', 'validation'), ('train', 'test'), ('validation', 'test')]):
        raise ValueError('Capture groups overlap')
    counts = {s: dict(Counter(r['closureStyle'] for r in selected if r['split'] == s))
              for s in groups}
    if any(min(counts[s].get(label, 0) for label in ('SHIRT', 'ADHESIVE')) < 1 for s in groups):
        raise ValueError('Both styles are needed in each split')
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(FEATURE_MODEL), sess_options=options, providers=['CPUExecutionProvider'])
    x = np.stack([embedding(session, args.folder / r['crops']['neckline']) for r in selected])
    y = np.array([r['closureStyle'] == 'SHIRT' for r in selected], dtype=float)
    split = np.array([r['split'] for r in selected])
    train, validation, test = (split == s for s in groups)
    weights = fit(x[train], y[train], .01, np.zeros(x.shape[1] + 1))
    validation_scores = sigmoid(x[validation] @ weights[:-1] + weights[-1])
    thresholds = [0., 1., *validation_scores.tolist()]
    threshold = max(thresholds, key=lambda t: (
        sum((validation_scores >= t) == y[validation]), -sum((validation_scores >= t) & (y[validation] == 0))))
    predictions = []
    for row, score in zip(selected, sigmoid(x @ weights[:-1] + weights[-1])):
        predictions.append({'source': row['source'], 'split': row['split'], 'group': row['captureGroup'],
                            'actual': row['closureStyle'], 'predicted': 'SHIRT' if score >= threshold else 'ADHESIVE',
                            'score': float(score)})
    report = {
        'status': 'candidate_needs_more_independent_examples',
        'counts': counts,
        'threshold': float(threshold),
        'validationCorrect': sum(r['actual'] == r['predicted'] for r in predictions if r['split'] == 'validation'),
        'testCorrect': sum(r['actual'] == r['predicted'] for r in predictions if r['split'] == 'test'),
        'testCount': sum(r['split'] == 'test' for r in predictions),
        'predictions': predictions,
        'limitation': 'Style labels come from a small visually reviewed subset; no validated closure state model exists.',
    }
    (args.folder / 'style-candidate-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    artifact = {
        'version': 'placket-style-candidate-v1',
        'featureDimension': int(x.shape[1]),
        'weights': weights[:-1].tolist(),
        'bias': float(weights[-1]),
        'shirtThreshold': float(threshold),
        'validationCorrect': report['validationCorrect'],
        'testCorrect': report['testCorrect'],
        'testCount': report['testCount'],
    }
    (args.folder / 'style-candidate-model.json').write_text(json.dumps(artifact), encoding='utf-8')
    print(json.dumps({k: v for k, v in report.items() if k != 'predictions'}, ensure_ascii=False))


if __name__ == '__main__':
    main()
