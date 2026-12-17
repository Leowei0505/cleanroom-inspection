"""Exploratory whole-upper-garment ROI CV using only PPT-derived labels."""
import csv, json, sys
from pathlib import Path
from precision_roi import DATA, OUT, PARTS, load, read
sys.path.insert(0, str(OUT / 'deps'))
from precision_features import Encoder, keys
from precision_train import matrix as legacy_matrix, stats
import cv2
import numpy as np
from sklearn.model_selection import GroupKFold
from sklearn.svm import SVC

manifest_path = Path.home() / 'Downloads/cleanroom-2026-12-15-labeled-split/manifest.json'
manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
photos = manifest['photos']
photo_by_name = {p['photo']: p for p in photos}
pose_by_name = json.loads((OUT / 'pose.json').read_text(encoding='utf-8'))
rows = [r.copy() for r in read(OUT / '補強標註.csv') if r[2] == '無塵衣' and r[-1] == '1']
for row in rows:
    row[3] = '合格' if photo_by_name[row[1]]['manualLabels']['suit'] == 'PASS' else 'NG'

upper_features_path = OUT / 'v4_ppt' / 'upper-mobile.npy'
upper_features_path.parent.mkdir(exist_ok=True)
if upper_features_path.exists():
    upper = np.load(upper_features_path, mmap_mode='r')
else:
    encoder = Encoder('mobile')
    rng = np.random.default_rng(20261217)
    upper = np.zeros((136, 2, 576), dtype='float32')
    index_rows = [['photo', 'left', 'top', 'right', 'bottom']]
    for photo in photos:
        name = photo['photo']
        i = int(photo['sourceSlide']) - 1
        image = load(DATA / '原始照片' / name)
        p = np.asarray(pose_by_name[name], dtype='float32')
        shoulder = (p[11, :2] + p[12, :2]) / 2
        hip = (p[23, :2] + p[24, :2]) / 2
        span = np.linalg.norm(p[11, :2] - p[12, :2])
        left = max(0, round(shoulder[0] - span * 1.0))
        right = min(image.shape[1], round(shoulder[0] + span * 1.0))
        top = max(0, round(shoulder[1] - span * .18))
        bottom = min(image.shape[0], round(hip[1] + span * .25))
        crop = image[top:bottom, left:right]
        if crop.size == 0:
            raise ValueError(f'Empty whole upper garment ROI for {name}')
        h, w = crop.shape[:2]
        transform = cv2.getRotationMatrix2D((w / 2, h / 2), rng.uniform(-4, 4), rng.uniform(.96, 1.07))
        transform[:, 2] += rng.uniform(-.03, .03, 2) * [w, h]
        augmented = cv2.warpAffine(crop, transform, (w, h), borderMode=cv2.BORDER_REFLECT)
        if rng.random() < .35:
            augmented = cv2.GaussianBlur(augmented, (3, 3), .8)
        augmented = cv2.convertScaleAbs(augmented, alpha=rng.uniform(.9, 1.1), beta=rng.uniform(-6, 6))
        upper[i] = encoder([crop, augmented])
        index_rows.append([name, left, top, right, bottom])
        if i % 20 == 0:
            print(f'features {i+1}/136', flush=True)
    np.save(upper_features_path, upper)
    with (OUT / 'v4_ppt' / 'upper-roi-index.csv').open('w', encoding='utf-8-sig', newline='') as f:
        csv.writer(f).writerows(index_rows)

data = np.load(OUT / 'mobile.npy', mmap_mode='r')
colors = np.load(OUT / 'color.npy', mmap_mode='r')
ids = np.array([int(r[0]) - 1 for r in rows])
y = np.array([int(r[3] == '合格') for r in rows])
groups = np.array([r[5] for r in rows])
base = data[ids]
col = colors[ids]
up = np.asarray(upper[ids])

def normalize_rows(a):
    return a / np.maximum(1e-7, np.linalg.norm(a, axis=-1, keepdims=True))

coat = legacy_matrix(base, col, ['style', 'collar', 'placket'], .45)
collar_placket = legacy_matrix(base, col, ['collar', 'placket'], .45)
candidate = [coat, up, normalize_rows(np.concatenate([up, collar_placket], axis=-1)), normalize_rows(np.concatenate([up, coat], axis=-1))]

def fit(feature, train):
    model = SVC(C=3, class_weight='balanced', kernel='linear').fit(feature[train].reshape(-1, feature.shape[-1]), np.repeat(y[train], 2))
    return model

def score(model, feature, indices):
    return model.decision_function(feature[indices, 0])

outer_predictions = np.full(len(y), -1)
details = [['photo', 'PPT', 'prediction', 'result', 'fold', 'ROI_mode', 'threshold', 'score', 'capture_group']]
for fold, (train, holdout) in enumerate(GroupKFold(5).split(ids, y, groups), 1):
    inner = list(GroupKFold(4).split(train, y[train], groups[train]))
    choices = []
    for mode, feature in enumerate(candidate):
        validation_score = np.zeros(len(train))
        for fit_ids, val_ids in inner:
            model = fit(feature, train[fit_ids])
            eval_ids = train[val_ids]
            validation_score[val_ids] = score(model, feature, eval_ids)
        for threshold in [-.3, -.15, 0, .15, .3]:
            tp, fn, tn, fp = stats(y[train], validation_score >= threshold)
            balanced = (tp / max(1, tp + fn) + tn / max(1, tn + fp)) / 2
            objective = .55 * balanced + .45 * (tp + tn) / len(train) - .03 * abs(threshold)
            choices.append((objective, mode, threshold))
    _, mode, threshold = max(choices)
    model = fit(candidate[mode], train)
    holdout_scores = score(model, candidate[mode], holdout)
    outer_predictions[holdout] = holdout_scores >= threshold
    for i, value in zip(holdout, holdout_scores):
        label = '合格' if outer_predictions[i] else 'NG'
        details.append([rows[i][1], rows[i][3], label, '正確' if label == rows[i][3] else '誤判', fold, mode, threshold, float(value), groups[i]])
    print('fold', fold, 'selected ROI mode', mode, 'threshold', threshold, 'n', len(holdout), flush=True)

tp, fn, tn, fp = stats(y, outer_predictions)
summary = [['ROI候選', '樣本數', '合格判對', '合格誤擋', 'NG判對', 'NG漏放', '正確率', '誤判率']]
summary.append(['選模後分組CV', len(y), tp, fn, tn, fp, f'{(tp+tn)/len(y):.2%}', f'{(fn+fp)/len(y):.2%}'])
for filename, content in [('torso-group-cv-summary.csv', summary), ('torso-group-cv-details.csv', details)]:
    with (OUT / 'v4_ppt' / filename).open('w', encoding='utf-8-sig', newline='') as f:
        csv.writer(f).writerows(content)
print(summary[-1], flush=True)
