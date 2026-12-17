"""Explore a browser-exportable RBF head with grouped nested validation."""
from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np
from sklearn.model_selection import GroupKFold
from sklearn.svm import SVC


ROOT = Path.home() / 'Desktop' / '無塵一新版本' / 'V4.1-原始PPT重裁確認'
KEYS = ['cap', 'fringe', 'earL', 'earR', 'mask', 'nose', 'wristL', 'wristR',
        'handL', 'handR', 'shoeL', 'shoeR', 'style', 'collar', 'placket', 'body']
REGIONS = {'頭套': ['fringe', 'earL', 'earR'],
           '無塵衣': ['style', 'collar', 'placket'],
           '手套': ['wristL', 'wristR', 'handL', 'handR']}


def rows_for(item):
    with (ROOT / '項目標籤索引.csv').open(encoding='utf-8-sig', newline='') as stream:
        return [r for r in csv.DictReader(stream) if r['項目'] == item and r['納入'] == '1']


def vectorize(features, colors, ids, regions, color_weight):
    positions = [KEYS.index(region) for region in regions]
    visual = np.asarray(features[ids][:, :, positions, :])
    if color_weight:
        color = np.asarray(colors[ids][:, :, positions, :])
        color /= np.maximum(np.linalg.norm(color, axis=-1, keepdims=True), 1e-7)
        visual = np.concatenate([visual, color * color_weight], axis=-1)
    visual = visual.reshape(len(ids), 2, -1)
    return visual / np.maximum(np.linalg.norm(visual, axis=-1, keepdims=True), 1e-7)


def fit_predict(x, y, train, test, c, gamma):
    model = SVC(C=c, gamma=gamma, kernel='rbf', class_weight='balanced')
    model.fit(x[train].reshape(-1, x.shape[-1]), np.repeat(y[train], 2))
    return model.decision_function(x[test, 0])


def tune(x, y, groups, train):
    inner = GroupKFold(min(4, len(set(groups[train]))))
    options = []
    for c in (.3, 3, 30):
        for gamma in (.5, 2, 8):
            scores = np.zeros(len(train), dtype=np.float32)
            for fit, validate in inner.split(train, y[train], groups[train]):
                scores[validate] = fit_predict(x, y, train[fit], train[validate], c, gamma)
            for threshold in (-.5, -.25, 0, .25, .5):
                pred = scores >= threshold
                truth = y[train]
                pass_recall = np.mean(pred[truth])
                ng_recall = np.mean(~pred[~truth])
                accuracy = np.mean(pred == truth)
                utility = .55 * (pass_recall + ng_recall) / 2 + .45 * accuracy
                options.append((utility, c, gamma, threshold))
    return max(options, key=lambda entry: entry[0])


def evaluate(item, features, colors, color_weight):
    rows = rows_for(item)
    ids = np.asarray([int(row['頁碼']) - 1 for row in rows])
    x = vectorize(features, colors, ids, REGIONS[item], color_weight)
    y = np.asarray([row['訓練標籤'] == 'PASS' for row in rows])
    groups = np.asarray([row['拍攝群組'] for row in rows])
    predictions = np.zeros(len(rows), dtype=bool)
    for train, test in GroupKFold(5).split(x, y, groups):
        if set(groups[train]) & set(groups[test]):
            raise AssertionError('Capture group leakage')
        _, c, gamma, threshold = tune(x, y, groups, train)
        predictions[test] = fit_predict(x, y, train, test, c, gamma) >= threshold
    return {'item': item, 'colorWeight': color_weight,
            'accuracy': round(float(np.mean(predictions == y)), 4),
            'passRecall': round(float(np.mean(predictions[y])), 4),
            'ngRecall': round(float(np.mean(~predictions[~y])), 4),
            'falseReject': int(np.sum(~predictions & y)),
            'falsePass': int(np.sum(predictions & ~y))}


def evaluate_holdout(item, features, colors, color_weight):
    rows = rows_for(item)
    ids = np.asarray([int(row['頁碼']) - 1 for row in rows])
    x = vectorize(features, colors, ids, REGIONS[item], color_weight)
    y = np.asarray([row['訓練標籤'] == 'PASS' for row in rows])
    groups = np.asarray([row['拍攝群組'] for row in rows])
    train = np.asarray([i for i, row in enumerate(rows) if row['原分組'] != 'test'])
    test = np.asarray([i for i, row in enumerate(rows) if row['原分組'] == 'test'])
    if not len(test) or set(groups[train]) & set(groups[test]):
        raise AssertionError('Invalid fixed holdout groups')
    _, c, gamma, threshold = tune(x, y, groups, train)
    prediction = fit_predict(x, y, train, test, c, gamma) >= threshold
    truth = y[test]
    return {'item': item, 'colorWeight': color_weight, 'photos': len(test),
            'accuracy': round(float(np.mean(prediction == truth)), 4),
            'passRecall': round(float(np.mean(prediction[truth])), 4),
            'ngRecall': round(float(np.mean(~prediction[~truth])), 4),
            'falseReject': int(np.sum(~prediction & truth)),
            'falsePass': int(np.sum(prediction & ~truth)),
            'c': c, 'gamma': gamma, 'threshold': threshold}


def main():
    features = np.load(ROOT / 'features/mobile.npy', mmap_mode='r')
    colors = np.load(ROOT / 'features/color.npy', mmap_mode='r')
    results = []
    holdout = []
    for item in REGIONS:
        for color_weight in (0, .4):
            result = evaluate(item, features, colors, color_weight)
            results.append(result)
            print(result, flush=True)
            holdout_result = evaluate_holdout(item, features, colors, color_weight)
            holdout.append(holdout_result)
            print('holdout', holdout_result, flush=True)
    (ROOT / '訓練成果/v42-rbf-group-cv.json').write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
    (ROOT / '訓練成果/v42-rbf-holdout.json').write_text(
        json.dumps(holdout, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
