from pathlib import Path
import csv,shutil,numpy as np
from PIL import Image
d=Path.cwd().parent
def read(p):return list(csv.reader((d/p).open(encoding='utf-8-sig')))[1:]
def save(p,r):
 with open(p+'.csv','w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(r)
P,R,N='PASS','待複核','NG'
def merge(a):return max(a,key=[P,R,N].index)
photos={k:(y,q) for m,k,y,h,q in read('第四階段_4.5.3_手套特徵強化/逐張.csv') if m=='翻轉複核'}
base={(k,int(f[:2])):(p,s) for k,f,c,l,s,p in read('第四階段_4.5_門檻校正/嚴格候選逐框.csv')}
base.update({(k,1):(p,s) for m,k,y,s,p,q in read('第四階段_4.5.2_頭套特徵強化/逐張對照.csv') if m=='B'})
base.update({(k,int(f[:2])):(p,s) for m,k,f,y,s,p in read('第四階段_4.5.3_手套特徵強化/逐框.csv') if m=='翻轉複核'})
root=d/'第四階段_4.1-4.3_ROI7檢查'/'01_逐張七框'
data={(k,int(f[:2])):(root/k/f,src,float(s)) for k,f,c,l,t,p,src,s,*_ in read('ROI7全照片系統判定/逐ROI系統判定.csv')}
def blue(path):
 a=np.array(Image.open(path).convert('RGB'),float);r,g,b=a.transpose(2,0,1)
 return ((b-r>25)&(b-g>8)).mean()
if __name__=='__main__':
 for k,(y,q) in photos.items():
  assert merge([base[k,i][0] for i in range(1,8)])==q
  if q!=R:continue
  dest=Path('01_五張合格待複核' if y==P else '02_遮擋對照')/k;dest.mkdir(exist_ok=True,parents=True)
  shutil.copy2(next((d/'2026-12-15').glob('*原始檔案'))/(k+'.jpg'),dest)
  for i in range(1,8):
   path,src,s=data[k,i]
   if base[k,i][0]==R or (y==R and i>=6):
    shutil.copy2(path,dest);print(k,i,base[k,i],round(s,4),round(blue(path),4))
 print(sorted((round(blue(data[k,i][0]),4),k,i) for k in photos for i in [6,7])[:10])
