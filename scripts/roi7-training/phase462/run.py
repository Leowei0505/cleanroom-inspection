"""Frozen MobileNet patch memory. Run phase4552/evaluate.py into Desktop/ROI7_462/4553 first."""
import csv,json
from collections import Counter
from pathlib import Path
import torch
import torchvision as tv
import torch.nn.functional as F
from PIL import Image

d=Path.home()/'Desktop'
out=d/'ROI7_462'
base=json.loads((out/'4553'/'結果.json').read_text(encoding='utf8'))
root=d/'第四階段_4.1-4.3_ROI7檢查'
def read(p):
    with p.open(encoding='utf-8-sig',newline='') as f:
        return list(csv.reader(f))[1:]
rows=[r for r in read(d/'第四階段_4.4_PASS特徵庫'/'明細.csv') if r[2]=='hand']
keys=[(r[0],r[1][:2].lstrip('0')) for r in rows]
groups=[r[4] for r in rows]
ref=[i for i,r in enumerate(rows) if r[5]=='參考庫']
assert len(set(keys))==len(rows)==272 and len(ref)==150
assert all(rows[i][3]=='PASS' and base[rows[i][0]]['actual']=='PASS' for i in ref)
assert all(base[k]['actualByRoi'][side]==r[3] and base[k]['captureGroup']==r[4] for (k,side),r in zip(keys,rows))

torch.set_grad_enabled(False)
torch.set_num_threads(4)
device='cuda' if torch.cuda.is_available() else 'cpu'
net=tv.models.mobilenet_v3_small(weights='IMAGENET1K_V1').features.eval().to(device)
tf=tv.transforms.Compose([tv.transforms.Resize((224,224)),tv.transforms.ToTensor(),
    tv.transforms.Normalize([.485,.456,.406],[.229,.224,.225])])
def patches(x):
    a=net[:9](x)
    b=net[9:12](a)
    levels=[F.normalize(F.adaptive_avg_pool2d(u,7),dim=1) for u in (a,b)]
    return F.normalize(torch.cat(levels,1).flatten(2).transpose(1,2),dim=-1)
xs=[]
for r in rows:
    with Image.open(root/'01_逐張七框'/r[0]/r[1]) as im:
        xs.append(tf(im.convert('RGB')))
x=torch.stack(xs)
q=torch.cat([patches(t.to(device)) for t in x.split(24)])
mirror=torch.cat([patches(t.to(device).flip(3)) for t in x[ref].split(24)])
memory=torch.cat([q[ref],mirror],1)
torch.save(dict(keys=[keys[i] for i in ref],groups=[groups[i] for i in ref],vectors=memory.cpu()),out/'PASS_hand_patches.pt')
# Cache nearest patch distance per capture group. Exclude both query and calibration groups.
by_group={}
for g in sorted(set(groups[i] for i in ref)):
    bank=memory[[j for j,i in enumerate(ref) if groups[i]==g]].flatten(0,1)
    by_group[g]=torch.cat([1-(t@bank.T).amax(-1) for t in q.split(16)])
def scores(excluded):
    ds=torch.stack([v for g,v in by_group.items() if g not in excluded]).amin(0)
    return ds.topk(5).values.mean(1)
pred={}
for g in sorted(set(groups)):
    train=[i for i in ref if groups[i]!=g]
    held=[i for i,h in enumerate(groups) if h==g]
    assert set(groups[i] for i in train).isdisjoint({g})
    calibration=[]
    for h in sorted(set(groups[i] for i in train)):
        calibration.append(scores({g,h})[[i for i in train if groups[i]==h]])
    threshold=torch.quantile(torch.cat(calibration),.99).item()
    val=scores({g})
    for i in held:
        k,s=keys[i]
        score=val[i].item()
        status='PASS' if score<=threshold else 'NG'
        if not base[k]['directRoi'][s]:
            status='待複核'
        pred[k,s]=(status,score,threshold,len(train))
assert len(pred)==272
def merge(values):
    return max(values,key=['PASS','待複核','NG'].index)
photos=[]
hands=[]
for k,r in sorted(base.items()):
    before=r['predictionByRoi']
    after=before.copy()
    for s in ('4','5'):
        p,score,t,n=pred[k,s]
        after[s]=p
        hands.append([k,s,r['actualByRoi'][s],before[s],p,score,t,n,r['captureGroup']])
    assert merge(before.values())==r['prediction']
    photos.append([k,r['actual'],r['prediction'],merge(after.values()),before['4'],after['4'],before['5'],after['5'],r['captureGroup']])
for name,head,dat in [('逐張對比','照片 判讀 原整體 新整體 原右手 新右手 原左手 新左手 拍攝組',photos),
                      ('手套分數','照片 ROI 判讀 原判定 新判定 異常距離 門檻 參考框數 拍攝組',hands)]:
    with (out/(name+'.csv')).open('w',encoding='utf-8-sig',newline='') as f:
        csv.writer(f).writerows([head.split(),*dat])
for data,start in [(photos,1),(hands,2)]:
    print(Counter(tuple(r[start:start+3]) for r in data))
print([r[:7] for r in hands if r[2]=='NG'])
print('changed',[(i,r[2],r[3]) for i,r in enumerate(photos,1) if r[2]!=r[3]])
