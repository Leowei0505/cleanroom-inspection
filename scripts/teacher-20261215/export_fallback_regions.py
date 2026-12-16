"""Export approximate crops for photos where complete Pose localization failed."""
import json
from pathlib import Path

from PIL import Image, ImageOps
from export_regions import REGIONS

ROOT = Path(r'C:\Users\user\Desktop\無塵一新版本')
DATA = Path(r'C:\Users\user\Downloads\cleanroom-2026-12-15-labeled-split')
SIDECARS = Path(r'C:\Users\user\Desktop\2026-12-15\2026-12-15 服裝儀容原始檔案')
BOXES = {'head': (.27,-.03,.73,.23), 'hood': (.27,-.03,.73,.20), 'mask': (.34,.07,.66,.23),
         'chest': (.12,.22,.88,.48), 'fullSuit': (.10,.20,.90,.78),
         'upperGarment': (.10,.20,.90,.48), 'lowerGarment': (.14,.48,.86,.78),
         'collar': (.34,.19,.66,.29), 'zipper': (.43,.23,.57,.72),
         'leftSleeve': (.66,.23,.96,.56), 'rightSleeve': (.04,.23,.34,.56),
         'leftHand': (.76,.49,1.10,.76), 'rightHand': (-.10,.49,.24,.76),
         'leftFoot': (.49,.81,.86,1.03), 'rightFoot': (.14,.81,.51,1.03)}

index = json.loads((ROOT/'裁切索引.json').read_text(encoding='utf-8'))
issues = json.loads((ROOT/'定位異常.json').read_text(encoding='utf-8'))
manifest = {r['photo']: r for r in json.loads((DATA/'manifest.json').read_text(encoding='utf-8'))['photos']}
added = 0
for name in sorted({r['photo'] for r in issues}):
    record = manifest[name]
    sidecar = json.loads((SIDECARS/Path(name).with_suffix('.json')).read_text(encoding='utf-8'))
    boxes = [e for e in sidecar.get('evidence', []) if e.get('label') == 'person']
    if not boxes:
        continue
    with Image.open(ROOT/'原始照片'/name) as source:
        image = ImageOps.exif_transpose(source).convert('RGB')
    for n, person in enumerate(boxes, 1):
        x,y = person['left'], person['top']
        w,h = person['right']-x, person['bottom']-y
        for region, (folder_label, category) in REGIONS.items():
            a,b,c,d = BOXES[region]
            bounds = (max(0,round((x+a*w)*image.width)), max(0,round((y+b*h)*image.height)),
                      min(image.width,round((x+c*w)*image.width)), min(image.height,round((y+d*h)*image.height)))
            if bounds[2]-bounds[0]<8 or bounds[3]-bounds[1]<8:
                continue
            verdict = record['manualLabels'][category]
            folder = ROOT/'訓練區域'/folder_label/('合格' if verdict=='PASS' else 'NG')
            folder.mkdir(parents=True,exist_ok=True)
            out = folder/f'{Path(name).stem}-p{n}-{region}-備用.jpg'
            image.crop(bounds).save(out,quality=95)
            index.append({'file': str(out.relative_to(ROOT)), 'source': name, 'region': region,
                          'photoLabel': verdict, 'split': record['split'], 'labelScope': 'whole_photo',
                          'localization': 'approximate_person_box_review_required', 'pixelBounds': bounds,
                          'sourceDeck': record['sourceDeck'], 'sourceSlide': record['sourceSlide']})
            added += 1
(ROOT/'裁切索引.json').write_text(json.dumps(index,ensure_ascii=False,indent=2),encoding='utf-8')
print(f'fallback crops={added}, total={len(index)}, photos={len({r["source"] for r in index})}')
