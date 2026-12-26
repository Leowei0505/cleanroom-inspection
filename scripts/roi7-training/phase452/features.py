from pathlib import Path
import csv,numpy as np
d=Path(__file__).resolve().parents[4]
def read(p):return list(csv.reader((d/p).open(encoding='utf-8-sig')))[1:]
rows=[r for r in read('第四階段_4.4_PASS特徵庫/明細.csv') if r[2]=='cap']
assert len(rows)==136
if __name__=='__main__':
 import torch,torchvision as tv
 torch.set_num_threads(4)
 w=tv.models.MobileNet_V3_Small_Weights.IMAGENET1K_V1
 net=tv.models.mobilenet_v3_small(weights=w).features.eval()
 from PIL import Image
 def load(r):
  im=Image.open(d/'第四階段_4.1-4.3_ROI7檢查'/'01_逐張七框'/r[0]/r[1]).convert('RGB')
  s=max(im.size);b=Image.new('RGB',(s,s),(124,116,104));b.paste(im,((s-im.width)//2,(s-im.height)//2))
  return w.transforms().__class__(crop_size=224,resize_size=224)(b)
 v={i:[] for i in (4,9,12)}
 with torch.inference_mode():
  for j in range(0,len(rows),32):
   x=torch.stack(list(map(load,rows[j:j+32])))
   for i,l in enumerate(net):
    x=l(x)
    if i in v:v[i].append(torch.nn.functional.normalize(x.mean((2,3))))
 np.savez('features.npz',**{str(i):torch.cat(a).numpy() for i,a in v.items()})

