"""Evaluate spatial MobileNet features with capture-group separation, offline."""
import csv
import json
import sys
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torchvision import models, transforms

ROOT = Path.home() / 'Desktop/無塵一新版本/V4.1-原始PPT重裁確認'
sys.path.insert(0, str(Path.home() / 'Desktop/無塵一新版本/精準裁切-v3/deps'))
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold

PARTS = {'頭套': ['fringe', 'earL', 'earR'],
         '無塵衣': ['style', 'collar', 'placket', 'body'],
         '手套': ['wristL', 'wristR', 'handL', 'handR']}


def read(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def main():
    index = {(int(r['頁碼']), r['部位']): ROOT / r['相對路徑'] for r in read(ROOT / 'ROI裁切索引.csv')}
    rows = [r for r in read(ROOT / '項目標籤索引.csv') if r['項目'] in PARTS and r['納入'] == '1']
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    torch.set_num_threads(4)
    network = models.mobilenet_v3_small(weights=models.MobileNet_V3_Small_Weights.DEFAULT).features.eval().to(device)
    transform = transforms.Compose([transforms.Resize((224, 224)), transforms.ToTensor(),
                                    transforms.Normalize((.485, .456, .406), (.229, .224, .225))])
    vectors = {}
    keys = list(index_key for index_key in index if index_key[1] in {k for v in PARTS.values() for k in v})
    with torch.inference_mode():
        for start in range(0, len(keys), 32):
            batch = keys[start:start + 32]
            images = []
            for key in batch:
                with Image.open(index[key]) as image:
                    images.append(transform(image.convert('RGB')))
            maps = network(torch.stack(images).to(device))
            for size in (1, 2, 3):
                pooled = torch.nn.functional.adaptive_avg_pool2d(maps, size).flatten(1)
                for key, vector in zip(batch, pooled.cpu().numpy()):
                    vectors[key, size] = vector
    results = []
    for item, regions in PARTS.items():
        subset = [r for r in rows if r['項目'] == item]
        y = np.asarray([r['訓練標籤'] == 'PASS' for r in subset])
        groups = np.asarray([r['拍攝群組'] for r in subset])
        for size in (1, 2, 3):
            x = np.stack([np.concatenate([vectors[(int(r['頁碼']), k), size] for k in regions]) for r in subset])
            # Standardization is fitted inside each training fold.
            from sklearn.pipeline import make_pipeline
            from sklearn.preprocessing import StandardScaler
            for c in (.01, .1, 1):
                prediction = np.zeros(len(y), dtype=bool)
                for train, test in GroupKFold(5).split(x, y, groups):
                    model = make_pipeline(StandardScaler(), LogisticRegression(C=c, class_weight='balanced', max_iter=500))
                    model.fit(x[train], y[train])
                    prediction[test] = model.predict(x[test])
                result = {'item': item, 'pool': size, 'C': c, 'accuracy': round(float(np.mean(prediction == y)), 4),
                          'passRecall': round(float(np.mean(prediction[y])), 4),
                          'ngRecall': round(float(np.mean(~prediction[~y])), 4)}
                results.append(result)
                print(result, flush=True)
    (ROOT / '訓練成果/v42-spatial-pilot.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
