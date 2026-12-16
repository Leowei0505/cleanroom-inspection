"""Recrop from original photos using the original PPT photo judgements."""
import json
import re
from collections import Counter
from datetime import datetime
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps
from pptx import Presentation

ROOT = Path(r'C:\Users\user\Desktop\無塵一新版本')
PPT = Path(r'C:\Users\user\Desktop\2026-12-15\原始修改前資料夾\2026-12-15 整理檢查服裝儀容分析報告.pptx')
STAGE = ROOT / '重新裁切暫存'
ITEMS = {'頭套':'hood','口罩':'mask','手套':'gloves','鞋套':'shoes','無塵衣':'suit'}


def main():
    labels = {}
    for number, slide in enumerate(Presentation(PPT).slides, 1):
        texts = [s.text.strip() for s in slide.shapes if s.has_text_frame and s.text.strip()]
        match = next((re.search(r'(2026/12/\d{2})\s+(\d{2}:\d{2}:\d{2})', t) for t in texts
                      if re.search(r'(2026/12/\d{2})\s+(\d{2}:\d{2}:\d{2})', t)), None)
        if not match: continue
        stamp = datetime.strptime(' '.join(match.groups()), '%Y/%m/%d %H:%M:%S').strftime('%Y%m%d-%H%M%S') + '.jpg'
        items = {ITEMS[t]: {'label': texts[i+1], 'note': texts[i+3]} for i,t in enumerate(texts[:-3]) if t in ITEMS}
        if len(items) != 5 or stamp in labels: raise ValueError(f'Invalid slide {number}')
        labels[stamp] = {'items':items,'slide':number}
    old = json.loads((ROOT/'裁切索引.json').read_text(encoding='utf-8'))
    if len(labels) != 136 or set(labels) != {r['source'] for r in old}: raise ValueError('Photo mapping mismatch')
    STAGE.mkdir(exist_ok=False)
    index = []
    for row in old:
        region = row['region']
        category = ('hood' if region in ('head','hood') else 'mask' if region=='mask' else
                    'gloves' if region in ('leftHand','rightHand') else 'shoes' if region in ('leftFoot','rightFoot') else 'suit')
        meta = labels[row['source']]
        item = meta['items'][category]
        verdict = {'合格':'PASS','NG':'NG'}[item['label']]
        with Image.open(ROOT/'原始照片'/row['source']) as source:
            image = ImageOps.exif_transpose(source).convert('RGB')
        w,h = image.size
        l,t,r,b = row['pixelBounds']
        bw,bh = r-l,b-t
        focus = 'project_roi'
        if region in ('head','hood'):
            l,t,r,b = l-.22*bw,t-.32*bh,r+.22*bw,b+.27*bh
            focus = 'expanded_hair_fringe_ears_neck'
        elif region in ('leftHand','rightHand'):
            # Include the wrist and a section of sleeve above the hand.
            l,t,r,b = l-.12*bw,t-.38*bh,r+.12*bw,b+.08*bh
            focus = 'glove_wrist_cuff'
        elif region in ('collar','zipper'):
            l,t,r,b = l-.30*bw,t-.15*bh,r+.30*bw,b+.20*bh
            focus = 'collar_placket_inner_clothing'
        elif region in ('fullSuit','upperGarment'):
            l,t,r,b = l-.03*bw,t-.10*bh,r+.03*bw,b+.05*bh
            focus = 'garment_front_collar'
        bounds = (max(0,round(l)),max(0,round(t)),min(w,round(r)),min(h,round(b)))
        if bounds[2]-bounds[0]<8 or bounds[3]-bounds[1]<8: raise ValueError(f'Invalid crop {row["source"]} {region}')
        # Sleeves have no negative examples under the requested rule.
        if region in ('leftSleeve','rightSleeve'): verdict = 'PASS'
        folder = Path(row['file']).parent.parent.name
        destination = STAGE / folder / ('合格' if verdict=='PASS' else 'NG')
        destination.mkdir(parents=True,exist_ok=True)
        name = Path(row['file']).name
        image.crop(bounds).save(destination/name,quality=96)
        index.append({'file':str((destination/name).relative_to(STAGE)), 'source':row['source'],
                      'region':region,'photoLabel':verdict,'pptPhotoLabel':item['label'], 'pptNote':item['note'],
                      'sourceDeck':PPT.name,'sourceSlide':meta['slide'],'pixelBounds':bounds,'focus':focus,
                      'labelScope':'photo_item', 'split':row['split'],
                      'localization': 'approximate_person_box_review_required' if '備用' in name else 'project_pose_roi_expanded' if focus!='project_roi' else 'project_pose_roi'})
    for folder in (STAGE).iterdir():
        if folder.is_dir():
            for label in ('合格','NG'): (folder/label).mkdir(exist_ok=True)
    (STAGE/'裁切索引.json').write_text(json.dumps(index,ensure_ascii=False,indent=2),encoding='utf-8')
    print('crops',len(index),'photos',len({r['source'] for r in index}), 'labels',dict(Counter(r['photoLabel'] for r in index)))


if __name__=='__main__': main()
