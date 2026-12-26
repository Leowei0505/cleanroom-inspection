import sys
sys.path.insert(0,'../第四階段_4.5.4_遮擋與複核')
from audit import *
import torch,torchvision as tv
from PIL import ImageOps
torch.set_num_threads(4)
net=tv.models.mobilenet_v3_small(weights='IMAGENET1K_V1').features[:5].eval()
tf=tv.transforms.Compose([tv.transforms.Resize((224,224)),tv.transforms.ToTensor(),tv.transforms.Normalize([.485,.456,.406],[.229,.224,.225])])
meta={(k,int(f[:2])):tuple(map(int,[x,y,w,h])) for k,f,_,_,_,x,y,w,h,*_ in read('第四階段_4.1-4.3_ROI7檢查/ROI.csv')}
groups={k:g for k,f,c,l,g,*_ in read('第四階段_4.4_PASS特徵庫/明細.csv')}
prior={(k,int(i)):q for k,i,*_,q in read('第四階段_4.5.4_遮擋與複核/鞋套可見度.csv') if k in photos}
before={k:q for k,_,_,_,_,q,_ in read('第四階段_4.5.4_遮擋與複核/逐張前後對照.csv')}
def crop(key):
 k,i=key;im=Image.open(data[key][0]).convert('RGB');w,h=im.size
 if i==1:return im.crop((0,0,w,int(h*.8)))
 if i==3:return im.crop((int(w*.22),0,int(w*.78),h))
 if i in (4,5):
  x,y,w,h=meta[key]
  with Image.open(next((d/'2026-12-15').glob('*原始檔案'))/(k+'.jpg')) as raw:
   return ImageOps.exif_transpose(raw).convert('RGB').crop((max(0,x-w//3),y,min(raw.width,x+w+w//3),min(raw.height,y+h+h//3)))
 return im
details=[];res={}
with torch.inference_mode():
 for parts in [[1],[3],[4,5],[6,7]]:
  keys=[(k,i) for k in sorted(groups,key=lambda k:(k in photos,k)) for i in parts]
  n=75*len(parts);g=np.array([groups[k] for k,i in keys])
  assert not set(g[:n])&set(g[n:])
  imgs=list(map(crop,keys))
  scores=[]
  for gray in [False,True]:
   x=torch.stack([tf(ImageOps.grayscale(im).convert('RGB') if gray else im) for im in imgs])
   v=torch.cat([torch.nn.functional.normalize(net(u).mean((2,3))) for u in x.split(32)])
   dist=(1-v@v[:n].T).numpy();dist[g[:,None]==g[None,:n]]=np.inf
   s=np.sort(dist)[:,:3].mean(1);scores.append(s/np.quantile(s[:n],.95))
  for j,key in enumerate(keys[n:],n):
   k,i=key;p=prior.get(key,base[key][0]);a,b=[float(s[j]) for s in scores]
   ok=data[key][1]=='直接' and (i<6 or blue(data[key][0])>=.30)
   new=P if p==R and i not in (4,5) and ok and max(a,b)<=1 else p
   res[key]=(p,new);details.append([k,i,p,a,b,new])
   if p!=P:
    print(k,i,p,round(a,3),round(b,3),new)
    folder=Path('複核框')/k;folder.mkdir(exist_ok=True,parents=True)
    imgs[j].save(folder/f'{i:02d}_特徵範圍.png')
    shutil.copy2(data[key][0],folder)
save('逐框比較',[['照片','ROI','原判','彩色距離比','灰階距離比','候選'],*details])
out=[]
for k,(y,_) in photos.items():
 a,b=[merge([res.get((k,i),(base[k,i][0],)*2)[j] for i in range(1,8)]) for j in [0,1]]
 assert a==before[k]
 out.append([k,y,a,b])
from collections import Counter
print(Counter(tuple(r[1:]) for r in out))
save('逐張比較',[['照片','標籤','原版','候選'],*out])

