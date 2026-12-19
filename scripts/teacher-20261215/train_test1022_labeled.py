"""Train offline five-item supplement candidates from user labels."""
import csv
import json
import pickle
import sys
from pathlib import Path
from precision_roi import ROOT, DATA, OUT, Pose, crop, load, read
sys.path.insert(0, str(OUT / 'deps'))
from precision_features import Encoder, keys, signals
from precision_train import matrix
import numpy as np
import cv2
from sklearn.svm import SVC

source = Path.home() / 'Desktop/Test1022/Test1022'
labels = json.loads((source / 'V43-部位標註.json').read_text(encoding='utf-8'))
dest = DATA / 'V4.3-標註補訓候選'
dest.mkdir(exist_ok=True)
heads = json.loads((ROOT / 'public/models/precision-v4-ppt-test/heads.json').read_text(encoding='utf-8'))
names = {'頭套':'無塵帽','口罩':'口罩','無塵衣':'無塵衣','手套':'手套','鞋套':'無塵鞋'}
canonical = read(DATA / '原始PPT-20區裁切覆核/五項原判核對/逐張判讀.csv')
base = np.load(OUT / 'mobile.npy', mmap_mode='r')
colors = np.load(OUT / 'color.npy', mmap_mode='r')
encoder, pose = Encoder('mobile'), Pose()
extra, extra_colors, usable, report = [], [], [], []
for path in sorted((source / 'NG').glob('*.jpg')):
    try:
        image = load(path)
        landmarks = pose(image)
        try:
            views, boxes = crop(image, landmarks)
        except AssertionError:
            # A close-up may put feet outside the frame. Only use labeled
            # visible regions; this photo has no shoe label.
            if labels.get(path.name, {}).get('無塵鞋') in ('PASS', 'NG'):
                raise
            padded = cv2.copyMakeBorder(image, 0, image.shape[0], 0, 0, cv2.BORDER_CONSTANT)
            views, boxes = crop(padded, landmarks)
        views = [cv2.flip(views[k], 1) if k.endswith('R') else views[k] for k in keys]
        extra.append(encoder(views)[None])
        extra_colors.append(np.stack([signals(v) for v in views])[None])
        usable.append(path.name)
        report.append([path.name, '裁切完成'])
    except Exception as e:
        report.append([path.name, type(e).__name__ + ': ' + str(e)])
    print(path.name, flush=True)
pose.det.close()
if not usable:
    raise RuntimeError('No usable supplemental crops')
extra, extra_colors = np.asarray(extra), np.asarray(extra_colors)
results = []
models = {}
for item, name in names.items():
    head = heads[item]
    ks, ratio = [k for k in head['ks'] if k in keys], head['ratio']
    ids = [int(r[0])-1 for r in canonical if r[6] in ('合格','NG') and r[2 + ['頭套','口罩','手套','鞋套','無塵衣'].index(item)] in ('合格','NG')]
    by_id = {int(r[0])-1:r for r in canonical}
    col = 2 + ['頭套','口罩','手套','鞋套','無塵衣'].index(item)
    y = [int(by_id[i][col] == '合格') for i in ids]
    x = list(matrix(base[ids, 0], colors[ids, 0], ks, ratio))
    new_ids = [i for i,n in enumerate(usable) if labels.get(n,{}).get(name) in ('PASS','NG')]
    if new_ids:
        x.extend(matrix(extra[new_ids, 0], extra_colors[new_ids, 0], ks, ratio))
        y.extend(int(labels[usable[i]][name] == 'PASS') for i in new_ids)
    model = SVC(kernel='linear', C=3, class_weight='balanced').fit(np.asarray(x), y)
    models[item] = {'model':model, 'ks':ks, 'ratio':ratio}
    results.append([name, len(ids), len(new_ids), sum(labels[usable[i]][name]=='PASS' for i in new_ids), sum(labels[usable[i]][name]=='NG' for i in new_ids), len(usable)-len(new_ids)])
with (dest / 'five-item-candidates.pkl').open('wb') as f:
    pickle.dump(models, f)
with (dest / 'training-counts.csv').open('w', encoding='utf-8-sig', newline='') as f:
    w=csv.writer(f)
    w.writerow(['項目','原始照片','新增','新增合格','新增NG','新增待確認或缺標籤'])
    w.writerows(results)
with (dest / 'crop-report.csv').open('w', encoding='utf-8-sig', newline='') as f:
    csv.writer(f).writerows([['照片','狀態'],*report])
print(results, flush=True)
