"""Photo-level offline training. Fixed views for evaluation, reviewed crops for training augmentation only."""
from pathlib import Path
import csv, json, shutil, hashlib, os
from collections import defaultdict,Counter
import numpy as np
from PIL import Image, ImageOps
import onnxruntime as ort
from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid, tally
d=Path.home()/'Desktop/無塵一新版本/原始PPT-20區裁切覆核'
new=d/'95筆NG定位覆核'
out=d/'五項合併離線-v2'
out.mkdir(exist_ok=True)
def read(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.reader(f))[1:]
def save(name,rows):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(rows)
base=read(d/'裁切索引.csv')
extra=read(new/'定位明細.csv')
truth={(r[1],r[2]):r for r in read(d/'原始判讀.csv')}
exclude={(r[1],r[2]) for r in extra if r[7]=='待確認'}
assert len(exclude)==9
parts={'頭套':[1,2,3,4],'口罩':[5,6],'手套':[11,12,13,14],'鞋套':[17,18],'無塵衣':[8,9,10]}
slots={'左耳側及頸邊':3,'右耳側及頸邊':4,'額頭帽緣':2,'鼻樑與口罩上緣':6,'完整口罩':5,'左手腕露膚':13,'右手腕露膚':14,'左手腕手錶':13,'胸前衣襟':9,'領口內搭外露':8,'領口開口':8}
merged=defaultdict(dict)
log=[['頁碼','照片','項目','判讀','拍攝群組','原分組','用途','來源','區域','檔案']]
groups={}
def add(n,item,k,label,src,origin):
    row=truth[n,item]
    assert (n,item) not in exclude and label==row[3]
    group,split=row[5:7]
    assert groups.setdefault(group,split)==split
    file=out/'合併資料'/split/item/label/(str(k).zfill(2)+'_'+src.name)
    file.parent.mkdir(parents=True,exist_ok=True)
    assert k not in merged[n,item]
    shutil.copyfile(src,file)
    assert src.read_bytes()==file.read_bytes()
    merged[n,item][k]=file
    log.append([row[0],n,item,label,group,split,'留出測試' if split=='test' else '建模',origin,k,file.relative_to(out)])
boxes={}
for r in base:
    n,k=r[1],int(r[2][:2])
    boxes[n,k]=tuple(map(int,r[7:11]))
    if r[5]=='待確認':continue
    item=next(i for i,v in parts.items() if k in v)
    add(n,item,k,r[5],d/r[-1],'原有')
for r in extra:
    if r[7]=='NG':add(r[1],r[2],slots[r[5]],r[7],new/r[-1],'覆核')
assert len(log)==1013 and len(merged)==479 and len(list((out/'合併資料').rglob('*.jpg')))==1012
save('合併索引.csv',log)
print('merged',Counter((r[6],r[7]) for r in log[1:]),flush=True)
opt=ort.SessionOptions()
opt.intra_op_num_threads=2
session=ort.InferenceSession(str(FEATURE_MODEL),sess_options=opt,providers=['CPUExecutionProvider'])
# Every original gets the same item-specific geometry, including both sides.
# No hand-selected location or label-dependent crop enters test scoring.
def rect(n,k):
    l,t,r,b=boxes[n,k]
    if k in (3,4):
        a,u,z,v=boxes[n,1]
        w=z-a
        x=(l+r)/2
        return (round(x-.27*w),round(u+.19*w),round(x+.27*w),round(v+.45*w))
    if k in (13,14):
        a,u,z,v=boxes[n,k-2]
        x=(a+z)/2
        w=z-a
        y=u+.38*w
        return tuple(map(round,(x-.41*w,y-.41*w,x+.41*w,y+.41*w)))
    return (l,t,r,b)
def views(n,item):
    with Image.open(d.parent/'原始照片'/n) as f:
        im=ImageOps.exif_transpose(f).convert('RGB')
    result=[]
    for k in parts[item]:
        path=out/'自動取景'/str(k)/n
        path.parent.mkdir(parents=True,exist_ok=True)
        im.crop(rect(n,k)).save(path,quality=96)
        result.append(embedding(session,path))
    return np.stack(result)
summary=[['項目','建模合格','建模NG','測試合格','測試NG','合格判對','合格誤擋','NG判對','NG漏放','正確率','誤判率']]
preds=[['頁碼','照片','項目','群組','PPT','預測','合格分數','結果']]
for item,ks in parts.items():
    keys=sorted(key for key in merged if key[1]==item)
    y=np.array([int(truth[key][3]=='合格') for key in keys])
    test=np.array([truth[key][6]=='test' for key in keys])
    assert not set(truth[key][5] for key in keys if truth[key][6]=='test') & set(truth[key][5] for key in keys if truth[key][6]!='test')
    x=np.stack([views(*key) for key in keys]).astype(float)
    aug=x[~test].copy()
    for j,i in enumerate(np.flatnonzero(~test)):
        for k,path in merged[keys[i]].items():
            aug[j,ks.index(k)]=embedding(session,path)
    def flat(z):return z.reshape(len(z),-1)/np.sqrt(len(ks))
    train=flat(np.concatenate([x[~test],aug]))
    p=fit(train,np.tile(y[~test],2),.001,np.zeros(train.shape[1]+1))
    file=out/(item+'.json')
    file.write_text(json.dumps(dict(item=item,regions=ks,encoder=FEATURE_MODEL.name,scale=1/np.sqrt(len(ks)),weights=p[:-1].tolist(),bias=p[-1],threshold=.5,penalty=.001),ensure_ascii=False),encoding='utf8')
    m=json.loads(file.read_text(encoding='utf8'))
    scores=sigmoid(flat(x[test])@m['weights']+m['bias'])
    result=tally(scores,y[test],.5)
    correct=result['passCorrect']+result['ngCorrect']
    total=int(test.sum())
    summary.append([item,int(y[~test].sum()),int((1-y[~test]).sum()),int(y[test].sum()),int((1-y[test]).sum()),*result.values(),f'{correct/total:.2%}',f'{1-correct/total:.2%}'])
    print(summary[-1],flush=True)
    for i,s in zip(np.flatnonzero(test),scores):
        r=truth[keys[i]]
        pred='合格' if s>=.5 else 'NG'
        preds.append([r[0],r[1],item,r[5],r[3],pred,float(s),'正確' if pred==r[3] else '誤判'])
save('五項測試統計.csv',summary)
save('留出測試明細.csv',preds)
save('誤判清單.csv',[preds[0]]+[r for r in preds[1:] if r[-1]=='誤判'])

