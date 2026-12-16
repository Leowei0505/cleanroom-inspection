"""Evaluate closure candidates by style without publishing them as verdict models."""
import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np
import onnxruntime as ort

from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid


def evaluate(rows, folder, session):
    report = {}
    for style in ('ADHESIVE', 'SHIRT'):
        selected = [r for r in rows if r['closureStyle'] == style and
                    (r['pptSuitLabel'] == 'PASS' or r['necklineDefect'] != 'UNREVIEWED'
                     or r['upperClosureDefect'] != 'UNREVIEWED')]
        counts = {split: dict(Counter(r['pptSuitLabel'] for r in selected if r['split'] == split))
                  for split in ('train', 'validation', 'test')}
        result = {'counts': counts, 'status': 'insufficient_examples'}
        if any(min(counts[s].get(label, 0) for label in ('PASS', 'NG')) < 1
               for s in ('train', 'validation', 'test')):
            report[style] = result
            continue
        x = np.stack([embedding(session, folder / r['crops']['upper_closure']) for r in selected])
        y = np.array([r['pptSuitLabel'] == 'PASS' for r in selected], dtype=float)
        split = np.array([r['split'] for r in selected])
        train, validation, test = (split == s for s in ('train', 'validation', 'test'))
        weights = fit(x[train], y[train], .01, np.zeros(x.shape[1] + 1))
        scores = sigmoid(x[validation] @ weights[:-1] + weights[-1])
        thresholds = [0., 1., *scores.tolist()]
        threshold = max(thresholds, key=lambda t: (sum((scores >= t) == y[validation]),
                                                     -sum((scores >= t) & (y[validation] == 0))))
        test_scores = sigmoid(x[test] @ weights[:-1] + weights[-1])
        result.update({
            'status': 'candidate_only',
            'validationCorrect': int(sum((scores >= threshold) == y[validation])),
            'testCorrect': int(sum((test_scores >= threshold) == y[test])),
            'testFalsePass': int(sum((test_scores >= threshold) & (y[test] == 0))),
            'threshold': float(threshold),
            'limitation': 'PPT whole-suit label is a proxy and does not certify this specific crop.',
        })
        report[style] = result
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', type=Path, required=True)
    args = parser.parse_args()
    rows = json.loads((args.folder / 'manifest.json').read_text(encoding='utf-8'))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(FEATURE_MODEL), sess_options=options, providers=['CPUExecutionProvider'])
    report = evaluate(rows, args.folder, session)
    (args.folder / 'closure-candidate-report.json').write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()
