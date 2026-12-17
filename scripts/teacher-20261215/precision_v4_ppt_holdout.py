"""Train V4 using PPT labels and score only the untouched PPT test split."""
import csv, json, os, pickle, sys
from pathlib import Path
from precision_roi import OUT, OLD, PARTS, read
sys.path.insert(0, str(OUT / 'deps'))
import numpy as np
from sklearn.model_selection import GroupKFold
from precision_train import train_one, predict, stats

OUTDIR = OUT / 'v4_ppt'
OUTDIR.mkdir(exist_ok=True)
canonical_rows = read(OLD / '五項原判核對' / '逐張判讀.csv')
canonical = {r[1]: dict(zip(['頭套', '口罩', '手套', '鞋套', '無塵衣'], r[2:7])) for r in canonical_rows}
allrows = read(OUT / '補強標註.csv')
data = np.load(OUT / 'mobile.npy', mmap_mode='r')
colors = np.load(OUT / 'color.npy', mmap_mode='r')
summary = [['項目', '測試數', '正確數', '錯判數', '正確率', '誤判率', '模型', '模式', '門檻']]
details = [['照片', '項目', 'PPT標籤', '預測', '結果', '分數', '門檻', '群組']]
models = {}

for item in PARTS:
    rows = [r.copy() for r in allrows if r[2] == item and r[-1] == '1']
    for row in rows:
        if row[1] not in canonical or row[3] != canonical[row[1]][item]:
            raise ValueError(f"Original PPT label mismatch for {row[1]} {item}: {row[3]}")
    ids = np.array([int(r[0]) - 1 for r in rows])
    y = np.array([int(r[3] == '合格') for r in rows])
    groups = np.array([r[5] for r in rows])
    tr = np.array([i for i, r in enumerate(rows) if r[6] == 'train'])
    te = np.array([i for i, r in enumerate(rows) if r[6] == 'test'])
    F = {'mobile': data[ids]}
    c = colors[ids]
    folds = list(GroupKFold(4).split(tr, y[tr], groups[tr]))
    choices = []
    for mode in range(4):
        scores = np.zeros(len(tr))
        for aa, bb in folds:
            model = train_one(item, rows, F['mobile'], c, tr[aa], mode)
            eval_ids = tr[bb]
            scores[bb] = predict(model, F['mobile'][eval_ids, 0], c[eval_ids, 0])
        for threshold in [-.3, -.15, 0, .15, .3]:
            tp, fn, tn, fp = stats(y[tr], scores >= threshold)
            balanced = (tp / max(1, tp + fn) + tn / max(1, tn + fp)) / 2
            objective = .55 * balanced + .45 * (tp + tn) / len(tr) - .03 * abs(threshold)
            choices.append((objective, mode, threshold))
    _, mode, threshold = max(choices)
    model = train_one(item, rows, F['mobile'], c, tr, mode)
    scores = predict(model, F['mobile'][te, 0], c[te, 0])
    pred = scores >= threshold
    tp, fn, tn, fp = stats(y[te], pred)
    accuracy = (tp + tn) / len(te)
    summary.append([item, len(te), tp + tn, fn + fp, f'{accuracy:.2%}', f'{1-accuracy:.2%}', 'mobile', mode, threshold])
    models[item] = ('mobile', mode, threshold, model)
    for i, score, guess in zip(te, scores, pred):
        label = '合格' if guess else 'NG'
        details.append([rows[i][1], item, rows[i][3], label, '正確' if label == rows[i][3] else '誤判', float(score), threshold, rows[i][5]])
    print(summary[-1], flush=True)

with (OUTDIR / 'test.csv').open('w', encoding='utf-8-sig', newline='') as f:
    csv.writer(f).writerows(details)
with (OUTDIR / 'test-summary.csv').open('w', encoding='utf-8-sig', newline='') as f:
    csv.writer(f).writerows(summary)
for item, model in models.items():
    with (OUTDIR / (item + '-test.pkl')).open('wb') as f:
        pickle.dump(model, f)
