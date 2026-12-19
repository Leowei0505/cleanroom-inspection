"""Export binary reference comparisons using the existing MobileNet features."""
import json
import sys
from pathlib import Path
from precision_roi import ROOT, DATA, OUT, read, Pose, crop, load
sys.path.insert(0, str(OUT / 'deps'))
from precision_features import Encoder, keys, signals
from precision_train import matrix
import cv2
import numpy as np

base = np.load(OUT / 'mobile.npy', mmap_mode='r')
colors = np.load(OUT / 'color.npy', mmap_mode='r')
rows = read(DATA / '原始PPT-20區裁切覆核/五項原判核對/逐張判讀.csv')
heads = json.loads((ROOT / 'public/models/precision-v43-supplement/heads.json').read_text(encoding='utf-8'))
source = Path.home() / 'Desktop/Test1022/Test1022'
labels = json.loads((source/'V43-部位標註.json').read_text(encoding='utf-8'))
encoder, pose = Encoder('mobile'), Pose()
extra, ec, el = [], [], []
for folder in ['OK','NG']:
    for path in sorted((source/folder).glob('*.jpg')):
        try:
            im = load(path)
            views, _ = crop(im, pose(im))
            views = [cv2.flip(views[k], 1) if k.endswith('R') else views[k] for k in keys]
            extra.append(encoder(views))
            ec.append(np.stack([signals(v) for v in views]))
            el.append({'無塵衣':'PASS','無塵鞋':'PASS'} if folder == 'OK' else labels.get(path.name, {}))
        except (ValueError, AssertionError, cv2.error):
            continue
pose.det.close()
gates, blocks, offset = {}, [], 0
for item, col, label in [('無塵衣',6,'無塵衣'),('鞋套',5,'無塵鞋')]:
    head = heads[item]
    valid = [r for r in rows if r[col] in ('合格','NG')]
    ids = [int(r[0])-1 for r in valid]
    x = matrix(base[ids,0], colors[ids,0], head['ks'], head['ratio'])
    y = [r[col] == '合格' for r in valid]
    ix = [i for i,l in enumerate(el) if l.get(label) in ('PASS','NG')]
    if ix:
        x = np.concatenate([x, matrix(np.asarray(extra)[ix], np.asarray(ec)[ix], head['ks'], head['ratio'])])
        y.extend(el[i][label] == 'PASS' for i in ix)
    y = np.asarray(y, dtype=bool)
    sim = x @ x.T
    np.fill_diagonal(sim, -2)
    delta = sim[:,y].max(axis=1) - sim[:,~y].max(axis=1)
    # Threshold selected on leave-one-photo-out reference comparisons.
    candidates = np.linspace(-.1,.1,401)
    def balanced(t):
        pred = delta >= t
        return ((pred[y]).mean() + (~pred[~y]).mean()) / 2
    threshold = max(candidates, key=lambda t: (balanced(t), -abs(t)))
    gates[item] = {'threshold':float(threshold), 'offset':offset, 'count':len(x),
                   'width':x.shape[1], 'positive':y.astype(int).tolist()}
    block = np.asarray(x, dtype='<f4')
    blocks.append(block.ravel())
    offset += block.size
    print(item, 'positive', int(y.sum()), 'negative', int((~y).sum()),
          'LOO balanced accuracy', round(float(balanced(threshold)),4), 'threshold', threshold)
target = ROOT/'public/models/precision-v442'
target.mkdir(exist_ok=True)
(target/'heads.json').write_text(json.dumps(heads, ensure_ascii=False), encoding='utf-8')
(target/'references.json').write_text(json.dumps(gates, ensure_ascii=False, separators=(',',':')), encoding='utf-8')
np.concatenate(blocks).tofile(target/'references.f32')
