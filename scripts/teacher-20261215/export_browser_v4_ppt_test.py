"""Export V4 train-split-only heads for browser parity testing."""
import json, pickle
from precision_roi import OUT, ROOT, PARTS

heads = {}
for item in PARTS:
    name, mode, threshold, model = pickle.load(open(OUT / 'v4_ppt' / (item + '-test.pkl'), 'rb'))
    ks, ratio, weights, bias, local, style = model
    heads[item] = {
        'name': name,
        'threshold': threshold,
        'ks': ks,
        'ratio': ratio,
        'w': weights.tolist(),
        'b': bias,
        'local': [{'ks': keys, 'w': w.tolist(), 'b': b} for keys, w, b in local],
        'style': {'w': style[0].tolist(), 'b': style[1]} if style else None,
    }

destination = ROOT / 'public/models/precision-v4-ppt-test'
destination.mkdir(parents=True, exist_ok=True)
(destination / 'heads.json').write_text(json.dumps(heads, ensure_ascii=False), encoding='utf-8')
print(destination / 'heads.json')
