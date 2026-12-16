"""Audit PPT column, embedded photos and current 20-region index. No model inference."""
import collections.abc, csv, io, hashlib, json, shutil
from pathlib import Path
from datetime import datetime
from collections import Counter
import numpy as np
from PIL import Image, ImageOps
from pptx import Presentation

home=Path.home()
root=home/'Desktop/無塵一新版本'
d=root/'原始PPT-20區裁切覆核'
ppt=home/'Desktop/2026-12-15/原始修改前資料夾/2026-12-15 整理檢查服裝儀容分析報告.pptx'
names=['頭套','口罩','手套','鞋套','無塵衣']
regions=['頭套']*4+['口罩']*2+['無塵衣']*4+['手套']*6+['鞋套']*4
def read(f):
    with (d/f).open(encoding='utf-8-sig') as src:
        return list(csv.DictReader(src))
def thumb(im):
    return np.asarray(ImageOps.exif_transpose(im).convert('RGB').resize((64,48)),dtype=np.float32)
photos=root/'原始照片'
files=sorted(photos.glob('*.jpg'))
sha={r['photo']:r['sha256'] for r in json.loads((home/'Downloads/cleanroom-2026-12-15-labeled-split/manifest.json').read_text('utf8'))['photos']}
assert len(files)==len(sha)==136
originals=[]
for f in files:
    assert hashlib.sha256(f.read_bytes()).hexdigest()==sha[f.name]
    with Image.open(f) as image:
        originals.append(thumb(image))
originals=np.stack(originals)
old=read('原始判讀.csv')
lookup={(r['照片'],r['項目']):r for r in old}
assert len(old)==len(lookup)==680
crops=read('裁切索引.csv')
index={(r['照片'],int(r['區域'][:2])):r for r in crops}
assert len(crops)==len(index)==len(list((d/'裁切').rglob('*.jpg')))==2720
rows=[]
details=[]
dist=[]
for page,slide in enumerate(Presentation(ppt).slides,1):
    text=[s for s in slide.shapes if s.has_text_frame and s.text.strip()]
    col=next(s.left for s in text if s.text.strip()=='照片判讀')
    stamp=next(s.text for s in text if s.text.startswith('2026/'))
    n=datetime.strptime(' '.join(stamp.split()),'%Y/%m/%d %H:%M:%S').strftime('%Y%m%d-%H%M%S.jpg')
    pic,=[s for s in slide.shapes if s.shape_type==13]
    with Image.open(io.BytesIO(pic.image.blob)) as im:
        errors=np.mean(abs(originals-thumb(im)),axis=(1,2,3))
    dist.append((page,n,files[errors.argmin()].name,round(float(errors.min()),3)))
    labels=[]
    for item in names:
        line,=[s for s in text if s.text.strip()==item]
        label,=[s.text.strip() for s in text if s.left==col and s.top==line.top]
        note=min((s for s in text if s.left==line.left and s.top>line.top),key=lambda s:s.top).text.strip()
        assert label in ['合格','NG']
        labels.append(label)
        r=lookup[n,item]
        assert (r['頁碼'],r['照片判讀'],r['說明'])==(str(page),label,note)
        valid=[]
        pending=[]
        for k,key in enumerate(regions,1):
            if key!=item: continue
            c=index[n,k]
            path=d/c['路徑']
            assert path.is_file() and path.parent.name==c['局部分類'] and path.parent.parent.name==c['區域']
            assert path.name==f'{page:03d}_{n}'
            assert (c['頁碼'],c['原判'],c['原說明'])==(str(page),label,note)
            assert c['局部分類'] in (label,'待確認')
            if c['局部分類']==label: valid.append(c['區域'])
            else: pending.append(c['區域']+' '+c['待確認原因'])
        details.append([page,n,item,label,note,r['分組'],r['舊人物框數'],len(valid),'、'.join(valid),'｜'.join(pending)])
    rows.append([page,n,*labels,'NG' if 'NG' in labels else '合格'])
assert len(rows)==len(set(r[1] for r in rows))==136
print('photo mismatch',[r for r in dist if r[1]!=r[2]],max(r[-1] for r in dist))
assert all(r[1]==r[2] for r in dist)
summary=[]
for i,item in enumerate(names+['整體'],2):
    ng=sum(r[i]=='NG' for r in rows)
    summary.append([item,136-ng,ng,136])
    print(summary[-1],Counter((r[3],bool(r[7])) for r in details if r[2]==item))
print(Counter(r['局部分類'] for r in crops))
out=d/'五項原判核對'
out.mkdir(exist_ok=False)
def write(name,head,data):
    with (out/(name+'.csv')).open('w',newline='',encoding='utf-8-sig') as stream:
        csv.writer(stream).writerows([head,*data])
write('五項統計',['項目','合格','NG','合計'],summary)
write('逐張判讀',['頁碼','照片',*names,'整體'],rows)
head=['頁碼','照片','項目','PPT照片判讀','原說明','原分組','舊人物框數','已分類裁切數','已分類區域','待確認區域及原因']
write('逐項核對',head,details)
write('NG全區待確認',head,[r for r in details if r[3]=='NG' and not r[7]])
write('圖像比對',['頁碼','時間對應原圖','縮圖最接近原圖','RGB平均絕對差'],dist)
for page,n,item,label,*rest in details:
    folder=out/'原圖分類'/item/label
    folder.mkdir(exist_ok=True,parents=True)
    target=folder/f'{page:03d}_{n}'
    shutil.copyfile(photos/n,target)
    assert hashlib.sha256(target.read_bytes()).hexdigest()==sha[n]
print('verified',len(list(out.rglob('*.jpg'))))
