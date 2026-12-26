from check import *
import torch,torchvision as tv,numpy as np
from PIL import Image,ImageOps
from collections import Counter
torch.set_num_threads(4);torch.set_grad_enabled(False)
net=tv.models.mobilenet_v3_small(weights='IMAGENET1K_V1').features.eval()
tf=tv.transforms.Compose([tv.transforms.Resize((224,224)),tv.transforms.ToTensor(),tv.transforms.Normalize([.485,.456,.406],[.229,.224,.225])])
P,R,N='PASS','�ݽƮ�','NG'
def merge(l):return max(l,key=[P,R,N].index)
def feat(t,deep=False):return torch.nn.functional.normalize((net if deep else net[:5])(torch.stack(t)).mean((2,3)))
def sq(im):
 w,h=im.size;s=max(w,h);b=Image.new('RGB',(s,s),(124,116,104));b.paste(im,((s-w)//2,(s-h)//2));return tf(b)
def alt(im,i):
 w,h=im.size
 if i==1:im=im.crop((0,0,w,int(h*.8)))
 if i==3:im=im.crop((int(w*.22),0,int(w*.78),h))
 return [tf(im),tf(ImageOps.grayscale(im).convert('RGB'))]
def dist(x,b):return (1-x@b.T).topk(3,largest=False).values.mean(1)
banks={};extra={}
for i,c in [(1,'cap'),(2,'mask'),(3,'coverall'),(4,'hand'),(6,'shoe')]:
 bank=torch.load(d/'�ĥ|���q_4.4_��M�S�x���'/'hand_local.pt' if i==4 else d/'�ĥ|���q_4.4_PASS�S�x�w'/(c+'.pt'),weights_only=True)
 banks[i]=bank['vectors']
 if i in [1,3,6]:
  rr=[r for r in read(d/'�ĥ|���q_4.4_PASS�S�x�w/����.csv') if r[2]==c and r[5]=='�ѦҮw']
  ims=[Image.open(root/'01_�v�i�C��'/r[0]/r[1]).convert('RGB') for r in rr]
  g=np.array([r[4] for r in rr])
  if i==1:banks[i]=feat(list(map(sq,ims)))
  extra[i]=[]
  for t in zip(*(alt(im,i) for im in ims)):
   v=feat(t);m=1-v@v.T;m[g[:,None]==g[None,:]]=torch.inf
   extra[i].append((v,torch.quantile(m.topk(3,largest=False).values.mean(1),.95)))
def flipped(path):
 u=Image.open(path).convert('RGB')
 return tf(u.crop((0,int(.32*u.height),u.width,u.height))).flip(2)
hb=torch.load(d/'�ĥ|���q_4.4_��M�S�x���'/'hand_local.pt',weights_only=True)
mirror=feat([flipped(root/'01_�v�i�C��'/k/f) for k,f in hb['ids']])
prev={r[0]:r[-1] for r in read(d/'�ĥ|���q_4.5.4.1_�|�i�S�x�j��/�v�i���.csv')}
old={r[0]:r[2] for r in read(d/'ROI7���Ӥ��t�ΧP�w/�v�Ӥ��P�w.csv')}
human={r[0]:r[1:6] for r in read(root/'�Ӥ��PŪ.csv')}
src=next((d/'2026-12-15').glob('*��l�ɮ�'))
assert len(js)==136 and not diff
out=[];results={}
for k,j in sorted(js.items()):
 start=time.perf_counter()
 im=ImageOps.exif_transpose(Image.open(src/(k+'.jpg'))).convert('RGB')
 images={};direct={}
 for b in j['roiBoxes']:
  i=b['classId']+1;x,y,w,h=box(b);images[i]=im.crop((x,y,x+w,y+h));direct[i]=not b.get('estimated',False)
 t=[sq(images[i]) for i in [2,3,6,7]]
 v=feat(t+[u.flip(2) for u in t[2:]],True)
 s={i:dist(v[a:a+1],banks[min(i,6)]).item() for a,i in enumerate([2,3,6,7])}
 s[1]=dist(feat([sq(images[1])]),banks[1]).item()
 pred={1:N if s[1]>.055780295655 else R if s[1]>.04626363 else P,2:R if s[2]>.23589173 else P,3:R if s[3]>.16224830 else P}
 nearest={}
 for i in [4,5]:
  u=images[i];h=tf(u.crop((0,int(.32*u.height),u.width,u.height)))
  a=1-feat([h])@torch.cat([banks[4],mirror]).T;a=a.reshape(2,-1)
  nearest[i]=float(a.min())
  s[i]=a[0].topk(3,largest=False).values.mean().item()
  pred[i]=P if i==5 and direct[i] and nearest[i]<=.005 else N if direct[i] and s[i]>.115 else R if s[i]>.1 and (not direct[i] or a.min(0).values.topk(3,largest=False).values.mean()>=.095) else P
 for i in [6,7]:
  r,g,b=np.asarray(images[i],float).transpose(2,0,1);blue=((b-r>25)&(b-g>8)).mean()
  pred[i]=R if blue<.10 or s[i]>.227134436 else P
  if direct[i] and blue>=.30 and dist(v[i-2:i-1],banks[6])<.227134436:pred[i]=P
  direct[i]=direct[i] and blue>=.30
 for i in [1,3,6,7]:
  if pred[i]==R and direct[i]:
   vv=feat(alt(images[i],i))
   if all(dist(u[None],ref)<=q for u,(ref,q) in zip(vv,extra[min(i,6)])):pred[i]=P
 q=merge(pred.values());ms=(time.perf_counter()-start)*1000
 results[k]=[pred,s,j['ms455']+ms,nearest]
 out.append([k,merge(human[k]),old[k],prev.get(k,'�ѦҮw'),q,j['ms455'],ms,j['ms455']+ms,*pred.values()])
with open('�v�i�P�w.csv','w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows([['�Ӥ�','�Ӥ��PŪ','4.5','4.5.4.1','4.5.5','�w��ms','�����tŪ��ms','���q�X�pms',*range(1,8)],*out])
Path('result.json').write_text(json.dumps(results))
print(Counter((r[2],r[4]) for r in out),Counter((r[3],r[4]) for r in out))
print([(i+1,r[:5]) for i,r in enumerate(out) if r[4]!=P])
a=np.array([r[7] for r in out]);print(a.mean(),np.percentile(a,[50,95,100]),sum(a<=2000),a[0])

