"""Train only the cap head, correcting the two user-reviewed Test1022 labels."""
import csv
import json
import os
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

root = Path.home() / 'Desktop/cleanroom-training'
out = root / 'v472-blackcap'
out.mkdir(exist_ok=True)
sys.path.insert(0, str(root / 'v46-ppt84'))
import train_v46_ppt84_manual8 as extra
import precision_v41_train as v41
from sklearn.model_selection import GroupKFold

labels = json.loads((root / 'v47/ppt-labels.json').read_text(encoding='utf8'))
with (root / 'v46-ppt136-photo-only/項目標籤索引-v46-ppt136-photo-only.csv').open(encoding='utf-8-sig') as stream:
    index = {r['照片']: r for r in csv.DictReader(stream) if r['項目'] == '頭套'}
indices = [int(index[r['photo']]['頁碼']) - 1 for r in labels]
features = np.load(v41.FEATURE_DIR / 'mobile.npy', mmap_mode='r')[indices]
colors = np.load(v41.FEATURE_DIR / 'color.npy', mmap_mode='r')[indices]
rows = []
for n, r in enumerate(labels, 1):
    old = index[r['photo']]
    rows.append([str(n), r['photo'], '頭套', r['labels']['頭套'], '', old['拍攝群組'],
                 '', '', old.get('定位標註', ''), ''])

targets = {'fb405247-50ea-46ba-9e23-5e0b5cf8aaec.jpg',
           'dd6b32d5-8f85-4e0f-a86a-5e884a251abf.jpg'}
supp = json.loads((root / 'v47/supplement-ng.json').read_text(encoding='utf8'))
records = []
for r in supp:
    if '頭套' not in r['labels']:
        continue
    path = Path(r['path'])
    label = 'PASS' if path.name in targets else r['labels']['頭套']
    group = 'test1022-session' if 'Test1022' in str(path) else r['group']
    records.append({'path': str(path), 'group': group, 'labels': {'頭套': label}})
assert sum(Path(r['path']).name in targets for r in records) == 2
manifest = out / 'supplement.json'
manifest.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding='utf8')
os.environ['V46_EXTRA_MANIFEST'] = str(manifest)

def upright(path):
    with Image.open(path) as im:
        return cv2.cvtColor(np.asarray(ImageOps.exif_transpose(im).convert('RGB')), cv2.COLOR_RGB2BGR)

extra.roi.load = upright
ef, ec, meta = extra.extract_extra()
good = [m for m in meta if m['status'] == 'ok']
assert len(good) == len(ef) == len(records), meta
for n, m in enumerate(good, len(labels) + 1):
    rows.append([str(n), m['file'], '頭套', '合格' if m['labels']['頭套'] == 'PASS' else 'NG',
                 '', m['group'], '', '', '', ''])
features = np.concatenate([features, ef])
colors = np.concatenate([colors, ec])
v41.configure_parts(v41.PARTS_V41, v41.KEYS_V41)
trainer = v41.trainer
y = np.array([int(r[3] == '合格') for r in rows])
groups = np.array([r[5] for r in rows])

def tune(tr):
    choices = []
    folds = list(GroupKFold(min(4, len(set(groups[tr])))).split(tr, y[tr], groups[tr]))
    for mode in range(6):
        full_model = trainer.train_one('頭套', rows, features, colors, tr, mode)
        full_scores = trainer.predict(full_model, features[tr, 0], colors[tr, 0])
        reviewed = np.array([rows[i][1] in targets for i in tr])
        ceiling = float(full_scores[reviewed].min() - 1e-5) if reviewed.any() else float('inf')
        scores = np.zeros(len(tr))
        for a, b in folds:
            model = trainer.train_one('頭套', rows, features, colors, tr[a], mode)
            scores[b] = trainer.predict(model, features[tr[b], 0], colors[tr[b], 0])
        thresholds = np.r_[np.quantile(scores, np.linspace(0, 1, 101)), 0]
        if reviewed.any():
            thresholds = np.r_[thresholds[thresholds <= ceiling], ceiling]
        for t in np.unique(thresholds):
            tp, fn, tn, fp = trainer.stats(y[tr], scores >= t)
            choices.append(((min(tp / max(1, tp + fn), tn / max(1, tn + fp)),
                             (tp + tn) / len(tr)), mode, float(t)))
    return max(choices, key=lambda z: z[0])[1:]

pred = np.zeros(len(y), dtype=bool)
for tr, te in GroupKFold(5).split(y, y, groups):
    mode, threshold = tune(tr)
    model = trainer.train_one('頭套', rows, features, colors, tr, mode)
    pred[te] = trainer.predict(model, features[te, 0], colors[te, 0]) >= threshold
    print('fold complete', flush=True)
tp, fn, tn, fp = trainer.stats(y, pred)
mode, threshold = tune(np.arange(len(y)))
model = trainer.train_one('頭套', rows, features, colors, np.arange(len(y)), mode)
ks, ratio, w, b, local, style = model
head = {'name': 'mobile', 'ks': list(ks), 'ratio': float(ratio), 'w': w.tolist(),
        'b': float(b), 'threshold': threshold,
        'local': [{'ks': list(k), 'w': v.tolist(), 'b': float(z)} for k, v, z in local],
        'style': None}
heads = json.loads((Path('public/models/precision-v471/heads.json')).read_text(encoding='utf8'))
heads['頭套'] = head
(out / 'candidate-heads.json').write_text(json.dumps(heads, ensure_ascii=False), encoding='utf8')
fit = trainer.predict(model, features[:, 0], colors[:, 0]) >= threshold
target_indices = [i for i, r in enumerate(rows) if r[1] in targets]
metrics = {'count': len(y), 'pass_count': int(y.sum()), 'ng_count': int((y == 0).sum()),
           'grouped_oof_accuracy': (tp + tn) / len(y), 'pass_rejected': fn, 'ng_allowed': fp,
           'pass_recall': tp / max(1, tp + fn), 'ng_recall': tn / max(1, tn + fp),
           'reviewed_black_in_training_correct': int(fit[target_indices].sum()),
           'reviewed_black_total': len(target_indices), 'mode': mode, 'threshold': threshold}
with (out / 'oof-predictions.csv').open('w', encoding='utf-8-sig', newline='') as stream:
    writer = csv.writer(stream)
    writer.writerow(['photo', 'group', 'label', 'prediction'])
    writer.writerows((r[1], r[5], r[3], '合格' if p else 'NG') for r, p in zip(rows, pred))
(out / 'metrics.json').write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding='utf8')
print(json.dumps(metrics, ensure_ascii=False), flush=True)
