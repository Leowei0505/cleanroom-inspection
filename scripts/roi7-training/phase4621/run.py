from pathlib import Path
import csv,torch,torchvision as tv
from PIL import Image
from collections import Counter
import torch.nn.functional as F
d=Path.home()/'Desktop'
out=d/'ROI7_4621'
def read(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.reader(f))[1:]
def save(name,head,data):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:
        csv.writer(f).writerows([head.split(),*data])
rows=read(d/'ROI7_462'/'手套分數.csv')
photos=read(d/'ROI7_462'/'逐張對比.csv')
details=read(d/'第四階段_4.4_PASS特徵庫'/'明細.csv')
lookup={(r[0],str(int(r[1][:2]))):r for r in details}
hands=[lookup[k,s] for k,s,*_ in rows]
refs=[i for i,r in enumerate(hands) if r[5]=='參考庫' and r[3]=='PASS']
shoes=[r for r in details if r[2]=='shoe' and r[5]=='參考庫' and r[3]=='PASS']
assert len(refs)==len(shoes)==150 and len(rows)==272
torch.set_grad_enabled(False)
torch.set_num_threads(4)
net=tv.models.mobilenet_v3_small(weights='IMAGENET1K_V1').features.eval()
tf=tv.transforms.Compose([tv.transforms.Resize((224,224)),tv.transforms.ToTensor(),tv.transforms.Normalize([.485,.456,.406],[.229,.224,.225])])
def features(x):
    a=net[:5](x)
    b=net[5:9](a)
    return F.normalize(torch.cat([F.normalize(u.mean((2,3))) for u in (a,b)],1))
def load(r):
    with Image.open(d/'第四階段_4.1-4.3_ROI7檢查'/'01_逐張七框'/r[0]/r[1]) as im:return tf(im.convert('RGB'))
ext=Image.open(out/'Hand_male_both_sides.jpg').convert('RGB')
w,h=ext.size
imgs=[load(r) for r in hands+shoes]+[tf(ext.crop((a,0,b,h))) for a,b in [(0,w//2),(w//2,w)]]
v=torch.cat([features(t) for t in torch.stack(imgs).split(24)])
reg=hands+shoes
dist=1-v[:272]@v.T
# Guard by relative distance to normal gloves versus bare hands or shoe material.
def score(ex):
    pos=[i for i in refs if hands[i][4] not in ex]
    neg=[i for i in range(272,len(reg)) if reg[i][4] not in ex]
    assert len(pos)==len(neg) and len(pos)>0
    a=dist[:,pos].topk(3,largest=False).values.mean(1)
    b=dist[:,neg].topk(3,largest=False).values.mean(1)
    c=dist[:,-2:].amin(1)
    return a-torch.minimum(b,c),b,c
groups={r[4] for r in hands}
results={}
for g in sorted(groups):
    cal=[]
    for h in sorted({hands[i][4] for i in refs}-{g}):
        cal.append(score({g,h})[0][[i for i in refs if hands[i][4]==h]])
    threshold=max(0.,torch.quantile(torch.cat(cal),.99).item())
    val,b,c=score({g})
    for i,r in enumerate(hands):
        if r[4]!=g:continue
        k,s,y,_,old=rows[i][:5]
        flag=old=='PASS' and val[i].item()>threshold
        results[k,s]=[k,s,y,old,'NG' if flag else old,val[i].item(),threshold,'鞋套材質' if b[i]<c[i] else '裸手',g]
assert len(results)==272 and len(groups)==25
data=[]
for k,y,_,old,_,right,_,left,g in photos:
    a,b=[results[k,s] for s in ('4','5')]
    assert [right,left]==[a[3],b[3]]
    new='NG' if 'NG' in [a[4],b[4]] else old
    data.append([k,y,old,new,right,a[4],left,b[4],g])
save('逐張比較.csv','照片 判讀 原整體 新整體 原右手 新右手 原左手 新左手 拍攝組',data)
save('手套比較.csv','照片 ROI 判讀 原判 新判 距離差 門檻 最近負例組 拍攝組',results.values())
print(Counter(tuple(r[1:4]) for r in data))
print(Counter(tuple(r[2:5]) for r in results.values()))
print([r for r in results.values() if r[3]!=r[4] or r[2]=='NG'])
