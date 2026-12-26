import csv,torch,cv2,numpy as np
from pathlib import Path
from PIL import Image
from torchvision.models import mobilenet_v3_small,MobileNet_V3_Small_Weights
from torchvision.transforms import Resize,ToTensor
import torch.nn.functional as F
torch.set_num_threads(4)
torch.set_grad_enabled(False)
d=Path(__file__).resolve().parents[3]
base=d/'第四階段_4.4_PASS特徵庫'
out=d/'第四階段_4.4_手套特徵比較'
out.mkdir(exist_ok=True)
rows=[r for r in csv.reader((base/'明細.csv').open(encoding='utf-8-sig')) if r[2]=='hand']
tr,te=([r for r in rows if r[5]==s] for s in ['參考庫','驗證'])
assert len(tr)==150 and len(te)==122 and not {r[4] for r in tr}&{r[4] for r in te}
net=mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.IMAGENET1K_V1).features.eval()
def read(r):
    im=Image.open(d/'第四階段_4.1-4.3_ROI7檢查'/'01_逐張七框'/r[0]/r[1]).convert('RGB')
    n=max(im.size)
    sq=Image.new('RGB',(n,n),(124,116,104))
    sq.paste(im,((n-im.width)//2,(n-im.height)//2))
    a=np.array(im.resize((224,224)))
    gray=cv2.cvtColor(a,cv2.COLOR_RGB2GRAY)
    edge=cv2.convertScaleAbs(cv2.Sobel(gray,cv2.CV_32F,1,0),alpha=.7)
    return [ToTensor()(Resize((224,224))(x)) for x in (sq,im,im.crop((0,int(im.height*.32),im.width,im.height)),Image.fromarray(edge).convert('RGB'))]
imgs=list(map(read,tr+te))
def extract(batch):
    x=(torch.stack(batch)-torch.tensor([.485,.456,.406])[:,None,None])/torch.tensor([.229,.224,.225])[:,None,None]
    result=[]
    for i,m in enumerate(net):
        x=m(x)
        if i in (4,8,12):
            result.append(F.normalize(F.adaptive_avg_pool2d(x,1).flatten(1)))
    return result
features=[]
for view in zip(*imgs):
    blocks=[extract(view[i:i+32]) for i in range(0,len(view),32)]
    features.extend(torch.cat(b) for b in zip(*blocks))
ng=torch.tensor([r[3]=='NG' for r in te])
def score(x):
    return (1-x[150:]@x[:150].T).topk(3,largest=False).values.mean(1)
def rank(s):
    return (s[~ng,None]>s[ng]).sum(0).tolist()
old=score(features[2])
assert np.allclose(old.numpy(),[float(r[6]) for r in te],atol=1e-5)
def mix(ids):
    return F.normalize(torch.cat([features[i] for i in ids],1))
variants=[[2],[3],[6],[9],[3,6,9],[6,6,3,9],[2,4,5,7,8,10],[2,5,8],[4,5,7,8]]+[[i] for i in (0,1,4,5,7,8,10,11)]
def save(name,records):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(records)
def ranks(s):
    return (s[~ng,None]>s).sum(0)
def summary(ids):
    s=score(mix(ids))
    delta=s[ng,None]-s[~ng]
    return [str(ids),*rank(s),float(((delta>0).float()+.5*(delta==0)).mean())]
results=[summary(ids) for ids in variants]
print(results[:6])
save('方案比較.csv',[['特徵編號','右手NG前的PASS數','左手NG前的PASS數','ROC AUC'],*results])
ids=[6]
x=mix(ids)
new=score(x)
torch.save(dict(ids=[r[:2] for r in tr],vectors=x[:150].clone(),feature_ids=ids),out/'hand_local.pt')
a,b=ranks(old),ranks(new)
detail=[[r[0],r[1],r[3],float(old[i]),float(new[i]),int(a[i]),int(b[i])] for i,r in enumerate(te)]
header=['照片','部位','標籤','原距離','新距離','原先排前的PASS數','目前排前的PASS數']
save('逐框比較.csv',[header,*sorted(detail,key=lambda r:-r[4])])
save('需核對.csv',[header,*[r for r in detail if r[2]=='NG' or r[-1]<max(rank(new))]])
print([r for r in detail if r[2]=='NG' or r[-1]<max(rank(new))])

