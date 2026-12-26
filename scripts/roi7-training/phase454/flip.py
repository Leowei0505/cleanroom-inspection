from audit import *
import torch, torchvision as tv
from PIL import ImageOps
torch.set_num_threads(4)
net=tv.models.mobilenet_v3_small(weights='IMAGENET1K_V1').features.eval()
tf=tv.transforms.Compose([tv.transforms.Resize((224,224)),tv.transforms.ToTensor(),tv.transforms.Normalize([.485,.456,.406],[.229,.224,.225])])
out=[]
with torch.inference_mode():
 for i,cat in [(1,'cap'),(3,'coverall'),(6,'shoe')]:
  bank=torch.load(d/'第四階段_4.4_PASS特徵庫'/(cat+'.pt'),weights_only=True)
  keys=[(k,j) for k in photos for j in ([6,7] if i==6 else [i])]
  def load(p):
   im=Image.open(p).convert('RGB');n=max(im.size);b=Image.new('RGB',(n,n),(124,116,104));b.paste(im,((n-im.width)//2,(n-im.height)//2));return tf(b)
  def feat(x):
   return torch.cat([torch.nn.functional.normalize(net[:5 if i==1 else 13](u).mean((2,3))) for u in x.split(32)])
  ref=feat(torch.stack([load(root/k/f) for k,f in bank['ids']])) if i==1 else bank['vectors']
  x=torch.stack([load(data[key][0]) for key in keys])
  a,b=[(1-feat(u)@ref.T).topk(3,largest=False).values.mean(1).tolist() for u in [x,x.flip(3)]]
  for key,v,w in zip(keys,a,b):
   p,s=base[key];assert abs(v-float(s or data[key][2]))<1e-5
   if p!=P:print(key,p,v,w)
   out.append([*key,v,w])
save('鏡像測試',[['照片','ROI','原距離','鏡像距離'],*out])
