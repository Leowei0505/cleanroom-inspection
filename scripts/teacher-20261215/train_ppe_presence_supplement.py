"""Offline garment-presence candidate. Original V4 files remain unchanged."""
import csv
import json
import pickle
import sys
from pathlib import Path
import cv2

from precision_roi import ROOT, DATA, OUT, Pose, load, read
sys.path.insert(0, str(OUT / 'deps'))
from precision_features import Encoder
import numpy as np
from sklearn.svm import SVC

SOURCE = Path.home() / 'Desktop/Test1022/Test1022/NG'
DEST = DATA / 'V4.3-補充訓練候選'
DEST.mkdir(parents=True, exist_ok=True)
files = sorted(SOURCE.glob('*.jpg'))
if len(files) != 12:
    raise ValueError('Expected the 12 reviewed supplement photos')
# Presence only. The blue polo in photo 10 is ordinary clothing.
labels = [1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1]
encoder = Encoder('mobile')
pose = Pose()
poses = json.loads((OUT / 'pose.json').read_text(encoding='utf-8'))
canonical = read(DATA / '原始PPT-20區裁切覆核' / '五項原判核對' / '逐張判讀.csv')

def upper(image, p):
    p = np.asarray(p)
    shoulder = (p[11, :2] + p[12, :2]) / 2
    hip = (p[23, :2] + p[24, :2]) / 2
    span = np.linalg.norm(p[11, :2] - p[12, :2])
    x, y = shoulder
    h, w = image.shape[:2]
    l, r = max(0, round(x-span)), min(w, round(x+span))
    t, b = max(0, round(y-.18*span)), min(h, round(hip[1]+.25*span))
    if r <= l or b <= t:
        raise ValueError('Invalid upper garment crop')
    return image[t:b, l:r], [l,t,r,b]

features, targets, manifest = [], [], []
for row in canonical:
    if row[6] != '合格':
        continue
    name = row[1]
    if name not in poses:
        continue
    image = load(DATA / '原始照片' / name)
    crop, _ = upper(image, poses[name])
    features.append(encoder([crop])[0])
    targets.append(1)

for i, (file, label) in enumerate(zip(files, labels), 1):
    try:
        image = load(file)
        crop, box = upper(image, pose(image))
        cropdir = DEST / 'upper-crops'
        cropdir.mkdir(exist_ok=True)
        cv2.imencode('.png', crop)[1].tofile(str(cropdir / f'{i:02}.png'))
        features.append(encoder([crop])[0])
        targets.append(label)
        manifest.append([i, file.name, label, *box, 'included'])
    except Exception as exc:
        manifest.append([i, file.name, label, '', '', '', '', str(exc)])
    print(f'{i}/12 processed', flush=True)
pose.det.close()
if not any(t == 0 for t in targets):
    raise RuntimeError('No usable non-garment example')
model = SVC(kernel='linear', C=3, class_weight='balanced').fit(features, targets)
with (DEST / 'garment-presence.pkl').open('wb') as f:
    pickle.dump(model, f)
with (DEST / 'supplement-manifest.csv').open('w', encoding='utf-8-sig', newline='') as f:
    writer = csv.writer(f)
    writer.writerow(['序號','照片','有無穿著(1/0)','左','上','右','下','狀態'])
    writer.writerows(manifest)
print('Training examples:', len(targets), 'negative:', targets.count(0), 'output:', DEST)
