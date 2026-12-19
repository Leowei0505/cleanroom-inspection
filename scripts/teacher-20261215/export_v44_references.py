"""Build lightweight garment and shoe reference gates from existing features."""
import json
import sys
from pathlib import Path
from precision_roi import ROOT, DATA, OUT, read, Pose, crop, load
sys.path.insert(0, str(OUT / 'deps'))
from precision_features import Encoder, keys, signals
import cv2
from precision_train import matrix
import numpy as np

base = np.load(OUT / 'mobile.npy', mmap_mode='r')
colors = np.load(OUT / 'color.npy', mmap_mode='r')
rows = read(DATA / '原始PPT-20區裁切覆核/五項原判核對/逐張判讀.csv')
heads = json.loads((ROOT / 'public/models/precision-v43-supplement/heads.json').read_text(encoding='utf-8'))
gates = {}
blocks = []
offset = 0
source = Path.home() / 'Desktop/Test1022/Test1022'
labels = json.loads((source/'V43-部位標註.json').read_text(encoding='utf-8'))
encoder, pose = Encoder('mobile'), Pose()
extra, extra_colors, extra_labels = [], [], []
for folder in ['OK', 'NG']:
    for path in sorted((source/folder).glob('*.jpg')):
        try:
            image = load(path)
            views, _ = crop(image, pose(image))
            views = [cv2.flip(views[k], 1) if k.endswith('R') else views[k] for k in keys]
            extra.append(encoder(views))
            extra_colors.append(np.stack([signals(v) for v in views]))
            extra_labels.append({'無塵衣':'PASS','無塵鞋':'PASS'} if folder == 'OK' else labels.get(path.name, {}))
        except (ValueError, AssertionError, cv2.error) as error:
            print('Skipped', path.name, type(error).__name__, flush=True)
pose.det.close()
for item, col in [('無塵衣', 6), ('鞋套', 5)]:
    head = heads[item]
    ids = [int(r[0])-1 for r in rows if r[col] == '合格']
    refs = matrix(base[ids, 0], colors[ids, 0], head['ks'], head['ratio'])
    similarities = refs @ refs.T
    np.fill_diagonal(similarities, -1)
    # Conservative lower bound from leave-one-photo-out similarities.
    threshold = float(np.quantile(similarities.max(axis=1), .025))
    label_key = '無塵衣' if item == '無塵衣' else '無塵鞋'
    selected = [i for i, label in enumerate(extra_labels) if label.get(label_key) == 'PASS']
    if selected:
        additional = matrix(np.asarray(extra)[selected], np.asarray(extra_colors)[selected], head['ks'], head['ratio'])
        refs = np.concatenate([refs, additional])
    print(item, 'supplemental references', len(selected), flush=True)
    block = np.asarray(refs, dtype='<f4')
    gates[item] = {'minimumSimilarity': threshold, 'offset': offset, 'count': len(block), 'width': block.shape[1]}
    blocks.append(block)
    offset += block.size
target = ROOT / 'public/models/precision-v441'
target.mkdir(exist_ok=True)
(target / 'heads.json').write_text(json.dumps(heads, ensure_ascii=False), encoding='utf-8')
(target / 'references.json').write_text(json.dumps(gates, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
np.concatenate([b.ravel() for b in blocks]).tofile(target/'references.f32')
print([(k, v['count'], v['minimumSimilarity']) for k,v in gates.items()])
