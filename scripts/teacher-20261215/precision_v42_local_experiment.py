"""Evaluate PPT-located local violations with capture-group separation.

Training is offline. The fitted heads can be exported to browser-side JSON later.
"""
from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold


ROOT = Path.home() / 'Desktop' / '無塵一新版本' / 'V4.1-原始PPT重裁確認'
INDEX = ROOT / '項目標籤索引.csv'
FEATURES = ROOT / 'features'
KEYS = ['cap', 'fringe', 'earL', 'earR', 'mask', 'nose', 'wristL', 'wristR',
        'handL', 'handR', 'shoeL', 'shoeR', 'style', 'collar', 'placket', 'body']
REGIONS = {
    '頭套': {'fringe': '額頭帽緣', 'earL': '左耳側', 'earR': '右耳側'},
    '無塵衣': {'collar': '領口', 'placket': '胸前衣襟'},
    '手套': {'wristL': '左手腕', 'wristR': '右手腕',
           'handL': '雙手袋狀物', 'handR': '雙手袋狀物'},
}


def item_rows(item: str) -> list[dict[str, str]]:
    with INDEX.open(encoding='utf-8-sig', newline='') as stream:
        return [r for r in csv.DictReader(stream) if r['項目'] == item and r['納入'] == '1']


def local_labels(rows: list[dict[str, str]], marker: str) -> np.ndarray:
    labels = np.full(len(rows), -1, dtype=np.int8)
    for i, row in enumerate(rows):
        if row['訓練標籤'] == 'PASS':
            labels[i] = 1
        elif marker in row['定位標註']:
            labels[i] = 0
    return labels


def fit_scores(rows, region_map, mobile, colors, train, test, color_weight):
    scores = np.ones((len(test), len(region_map)), dtype=np.float32)
    ids = np.asarray([int(r['頁碼']) - 1 for r in rows])
    for col, (region, marker) in enumerate(region_map.items()):
        key = KEYS.index(region)
        labels = local_labels(rows, marker)
        usable = train[labels[train] >= 0]
        if len(set(labels[usable])) < 2:
            continue
        x_mobile = np.asarray(mobile[ids, 0, key], dtype=np.float32)
        x_color = np.asarray(colors[ids, 0, key], dtype=np.float32)
        vectors = np.concatenate((x_mobile, color_weight * x_color), axis=1)
        model = LogisticRegression(C=10, class_weight='balanced', solver='liblinear', max_iter=300)
        model.fit(vectors[usable], labels[usable])
        scores[:, col] = model.predict_proba(vectors[test])[:, 1]
    return scores.min(axis=1)


def tune_threshold(rows, region_map, mobile, colors, train, groups, color_weight):
    y = np.asarray([r['訓練標籤'] == 'PASS' for r in rows])
    scores = np.zeros(len(train), dtype=np.float32)
    inner = GroupKFold(min(4, len(set(groups[train]))))
    for fit, validate in inner.split(train, y[train], groups[train]):
        scores[validate] = fit_scores(rows, region_map, mobile, colors,
                                      train[fit], train[validate], color_weight)
    best = (-1, .5)
    for threshold in np.arange(.1, .91, .05):
        prediction = scores >= threshold
        positive = y[train]
        pass_recall = np.mean(prediction[positive])
        ng_recall = np.mean(~prediction[~positive])
        accuracy = np.mean(prediction == positive)
        utility = .55 * (pass_recall + ng_recall) / 2 + .45 * accuracy
        if utility > best[0]:
            best = (utility, threshold)
    return best[1]


def evaluate(item, region_map, mobile, colors, color_weight):
    rows = item_rows(item)
    y = np.asarray([r['訓練標籤'] == 'PASS' for r in rows])
    groups = np.asarray([r['拍攝群組'] for r in rows])
    prediction = np.zeros(len(rows), dtype=bool)
    for train, test in GroupKFold(5).split(rows, y, groups):
        if set(groups[train]) & set(groups[test]):
            raise AssertionError('Capture group leakage')
        threshold = tune_threshold(rows, region_map, mobile, colors, train, groups, color_weight)
        prediction[test] = fit_scores(rows, region_map, mobile, colors,
                                      train, test, color_weight) >= threshold
    p = y.sum()
    n = len(y) - p
    summary = {'item': item, 'colorWeight': color_weight, 'photos': len(rows),
            'accuracy': round(float(np.mean(prediction == y)), 4),
            'passRecall': round(float(np.sum(prediction & y) / p), 4),
            'ngRecall': round(float(np.sum(~prediction & ~y) / n), 4),
            'falseReject': int(np.sum(~prediction & y)),
            'falsePass': int(np.sum(prediction & ~y))}
    errors = [{'item': item, 'colorWeight': color_weight, 'page': row['頁碼'],
               'photo': row['照片'], 'PPT': row['訓練標籤'],
               'prediction': 'PASS' if prediction[i] else 'NG',
               'location': row['定位標註'], 'group': row['拍攝群組']}
              for i, row in enumerate(rows) if prediction[i] != y[i]]
    return summary, errors


def main():
    mobile = np.load(FEATURES / 'mobile.npy', mmap_mode='r')
    colors = np.load(FEATURES / 'color.npy', mmap_mode='r')
    results = []
    all_errors = []
    for item, region_map in REGIONS.items():
        for color_weight in (0, .4):
            result, errors = evaluate(item, region_map, mobile, colors, color_weight)
            results.append(result)
            all_errors.extend(errors)
            print(result, flush=True)
    output = ROOT / '訓練成果' / 'v42-local-group-cv.json'
    output.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
    (ROOT / '訓練成果' / 'v42-local-errors.json').write_text(
        json.dumps(all_errors, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
