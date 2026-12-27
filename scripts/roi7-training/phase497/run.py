from pathlib import Path
import csv,json,sys,collections
import numpy as np,cv2,torch,torchvision as tv,torch.nn.functional as F
from PIL import Image,ImageOps
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits
threadpool_limits(2);torch.set_num_threads(3)
z=Path(__file__).resolve().parent
t=z.parent;f=t/'依階段/03_第四階段';ext=t/'依版本/V4.8/ROI7_48'
def read(p):return list(csv.reader(p.open(encoding='utf-8-sig')))
def load(p):return json.loads(p.read_text('utf-8-sig'))
rows=load(t/'4.9.6_ROI7_165張/A.json');base=load(z/'baseline.json')
entries=load(z/'Test1022_人工判讀497.json')['entries']
truth={(r[0],int(r[1][:2])-1):r[3] for r in read(next(f.glob('4.1-4.3*/第四*/ROI.csv')))[1:]}
groups={r[0]:r[4] for r in read(next(f.glob('4.4_手套特徵/第四階段_4.4_PASS特徵庫/明細.csv')))[1:]}
assert len(entries)==29 and len(rows)==len(base)==165 and len(truth)==952
y=[];g=[];ret=[];names=['頭套','口罩','無塵衣','右手套','左手套','右鞋套','左鞋套'];opts=['PASS','NG','待複核']
for i,r in enumerate(rows,1):
 p=Path(r['path'])
 if i<=136:
  y.append([truth[p.stem,j] for j in range(7)]);g.append(groups[p.stem])
 else:
  e=entries[i-137];assert e['file']==p.name and e['id']==i
  y.append(e['labels']);g.append('new'+str(next(k for k,s in enumerate([[137,140,145,149,157,162],[138,139,141,142,151,158],[146,147,154,165],[143,144,150,152,156,161,163,155],[148,153,159,160,164]]) if i in s)))
  if e['retake']:ret.append(i)
assert set(sum(y,[]))==set(opts)
Y=np.array([[opts.index(a) for a in r] for r in y]);B=np.array([[opts.index(a) for a in r['labels']] for r in base])
G=np.array(g);valid=np.array([i not in ret for i in range(1,166)])
def crop(i,j,im):
 b=base[i]['crops'][j]
 if not b:return Image.new('RGB',(160,160))
 a,c,w,h=b['pixels'].values();return im.crop((a,c,a+w,c+h))
class Net(torch.nn.Module):
 def __init__(self):
  super().__init__();self.net=tv.models.mobilenet_v3_small(weights='IMAGENET1K_V1').features
 def forward(self,x):
  x=x.permute(0,3,1,2).float()/255
  x=(x-x.new_tensor([.485,.456,.406])[None,:,None,None])/x.new_tensor([.229,.224,.225])[None,:,None,None]
  a=self.net[:5](x);b=self.net[5:9](a);c=self.net[9:](b)
  return F.normalize(torch.cat([F.normalize(q.mean((2,3))) for q in (a,b,c)],1))
extra=read(ext/'split.csv')
if __name__=='__main__':
 print(collections.Counter(G),ret)
 if not (z/'emb.npy').exists():
  data=[]
  def add(im):data.append(cv2.resize(np.asarray(im),(160,160)))
  for i,r in enumerate(rows):
   im=ImageOps.exif_transpose(Image.open(r['path'])).convert('RGB')
   for j in range(7):add(crop(i,j,im))
  for a,_,_ in extra:add(Image.open(ext/a).convert('RGB'))
  x=torch.from_numpy(np.stack(data));net=Net().eval().cuda()
  with torch.no_grad():np.save(z/'emb.npy',torch.cat([net(q.cuda()).cpu() for q in x.split(48)]).numpy())
  np.save(z/'inputs.npy',x[:1155].numpy())


def train():
 features=np.load(z/'emb.npy');X=features[:1155].reshape(165,7,-1);E=features[1155:]
 results=[]
 for group in [*sorted(set(G)),None]:
  tr=valid&(G!=group);te=np.where(G==group)[0] if group else np.arange(165)
  heads=[];scores=[]
  for j in range(7):
   cats=[j] if j<3 else ([3,4] if j<5 else [5,6])
   a=X[tr][:,cats].reshape(-1,X.shape[2]);b=Y[tr][:,cats].flatten()
   neg=E[[int(s[1])==min(j,3) + int(j>=5) for s in extra]]
   a=np.vstack([a,neg]);b=np.r_[b,np.ones(len(neg),int)]
   for target in [1,2]:
    ok=(b!=2) if target==1 else np.ones(len(b),bool)
    if not (b==target).any():w=np.r_[np.zeros(X.shape[2]),-20.]
    else:
     clf=LogisticRegression(C=15,class_weight='balanced',max_iter=400).fit(a[ok],b[ok]==target)
     w=np.r_[clf.coef_[0],clf.intercept_]
    heads.append(w);scores.append(X[te,j]@w[:-1]+w[-1])
  if group is None:np.save(z/'heads.npy',np.array(heads,dtype=np.float32))
  results.append((te,np.stack(scores,1).reshape(len(te),7,2)))
 cv=np.empty((165,7,2))
 for ii,s in results[:-1]:cv[ii]=s
 np.savez(z/'scores.npz',cv=cv,replay=results[-1][1])
if __name__=='__main__':
 train()
