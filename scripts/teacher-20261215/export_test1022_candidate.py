import json
import pickle
import sys
from pathlib import Path
from precision_roi import ROOT, DATA, OUT
sys.path.insert(0, str(OUT / 'deps'))
source = DATA / 'V4.3-標註補訓候選/five-item-candidates.pkl'
with source.open('rb') as f:
    models = pickle.load(f)
heads = {}
for item, entry in models.items():
    model = entry['model']
    heads[item] = {
        'name': 'mobile', 'threshold': 0, 'ks': entry['ks'],
        'ratio': entry['ratio'], 'w': model.coef_[0].tolist(),
        'b': float(model.intercept_[0]), 'local': [], 'style': None,
    }
target = ROOT / 'public/models/precision-v43-supplement'
target.mkdir(parents=True, exist_ok=True)
(target / 'heads.json').write_text(json.dumps(heads, ensure_ascii=False), encoding='utf-8')
print(target)
