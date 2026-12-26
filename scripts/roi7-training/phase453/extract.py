from pathlib import Path
import csv,numpy as np
d=Path(__file__).resolve().parents[4]
def read(p):return list(csv.reader((d/p).open(encoding='utf-8-sig')))[1:]
rows=[r for r in read('第四階段_4.4_PASS特徵庫/明細.csv') if r[2]=='hand']
rows.sort(key=lambda r:r[5]!='參考庫')
if __name__=='__main__':
 import torch,torchvision as tv,cv2
 from PIL import Image
 import torch.nn.functional as F
 torch.set_num_threads(4)
 net=tv.models.mobilenet_v3_small(weights='IMAGENET1K_V1').features[:5].eval()
 tf=tv.transforms.Compose([tv.transforms.Resize((224,224)),tv.transforms.ToTensor(),tv.transforms.Normalize([.485,.456,.406],[.229,.224,.225])])
 def load(r):
  im=Image.open(d/'第四階段_4.1-4.3_ROI7檢查'/'01_逐張七框'/r[0]/r[1]).convert('RGB')
  a=np.array(im.resize((224,224)).convert('L'))
  edge=Image.fromarray(cv2.Canny(a,40,100)).convert('RGB')
  return [tf(im.crop((0,int(im.height*k),im.width,im.height))) for k in (.32,0,.16,.45)]+[tf(edge)]
 data=list(map(load,rows));out={}
 with torch.inference_mode():
  for i,v in enumerate(zip(*data)):
   t=torch.stack(v)
   for flip in range(2):
    f=torch.cat([net(u) for u in (t.flip(3) if flip else t).split(32)])
    for size in [1,2]:
     out[f'{i}{flip}{size}']=F.normalize(F.adaptive_avg_pool2d(f,size).flatten(1)).numpy()
 np.savez('hands.npz',**out)

