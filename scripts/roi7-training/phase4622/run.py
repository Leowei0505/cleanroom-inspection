"""Paired replay. First regenerate phases 462 and 4621 with the same capture groups."""
from pathlib import Path
import csv,cv2,json
import numpy as np
from collections import Counter
d=Path.home()/'Desktop'
out=d/'ROI7_4622'
out.mkdir(exist_ok=True)
def read(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.reader(f))[1:]
def save(name,header,data):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:
        csv.writer(f).writerows([header.split(),*data])
details=read(d/'第四階段_4.4_PASS特徵庫'/'明細.csv')
lookup={(r[0],str(int(r[1][:2]))):r for r in details}
old=read(d/'ROI7_4621'/'手套比較.csv')
photos=read(d/'ROI7_4621'/'逐張比較.csv')
base=json.loads((d/'ROI7_462'/'4553'/'結果.json').read_text(encoding='utf8'))
assert len(photos)==136 and len(old)==272 and len(set(r[-1] for r in old))==25
def shape(r):
    path=d/'第四階段_4.1-4.3_ROI7檢查'/'01_逐張七框'/r[0]/r[1]
    im=cv2.resize(cv2.imdecode(np.fromfile(path,np.uint8),1),(128,128))
    b,g,red=cv2.split(im.astype(float))
    mask=((b-red>20)&(b-g>7)).astype('uint8')
    mask=cv2.morphologyEx(mask,cv2.MORPH_CLOSE,np.ones((3,3),np.uint8))
    cs=cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]
    if not cs:return 0,0,0,0
    c=max(cs,key=cv2.contourArea)
    area=cv2.contourArea(c)
    hull=cv2.contourArea(cv2.convexHull(c))
    # Count persistent gaps between finger-like projections along either axis.
    filled=cv2.drawContours(np.zeros_like(mask),[c],0,1,-1)
    def gaps(m):
        starts=np.diff(np.pad(m.astype(int),((0,0),(1,0))),axis=1)==1
        return float((starts.sum(1)>=2).mean())
    gray=cv2.cvtColor(im,cv2.COLOR_BGR2GRAY)
    inside=cv2.erode(mask,np.ones((7,7),np.uint8))>0
    # Interior wrinkles, avoiding the crop boundary and background.
    edges=cv2.Canny(cv2.GaussianBlur(gray,(5,5),1),24,60)>0
    return area/16384,area/max(1,hull),max(gaps(filled),gaps(filled.T)),float(edges[inside].mean()) if inside.any() else 0
names=['A輪廓','B指縫','C輪廓指縫與皺褶']
hands={}
for k,s,y,raw,prev,delta,t,kind,group in old:
    r=lookup[k,s]
    assert r[4]==group and r[3]==y and (k,s) not in hands
    area,solid,gap,edge=shape(r)
    # Recheck only an incremental shoe-material rejection. Unclear masks retain previous status.
    tests=[solid>=.85,gap<=.15,(solid>=.85 or gap<=.15) and edge>=.04]
    decisions=[('PASS' if raw=='PASS' and prev=='NG' and kind=='鞋套材質' and area>=.2 and not test else prev) for test in tests]
    hands[k,s]=[k,s,y,prev,*decisions,area,solid,gap,edge,group]
def overall(v):
    return max(v,key=['PASS','待複核','NG'].index)
data=[]
for k,y,_,prev,*rest in photos:
    vals=[]
    for j in range(3,7):
        pred=base[k]['predictionByRoi'].copy()
        for s in ('4','5'):pred[s]=hands[k,s][j]
        vals.append(overall(pred.values()))
    assert vals[0]==prev
    data.append([k,y,*vals,rest[-1]])
save('逐張比較.csv','照片 人工 4621 A B C 拍攝組',data)
save('結構分數.csv','照片 ROI 人工 4621 A B C 面積比 凸包填充率 多段掃描線比例 內部邊緣密度 拍攝組',hands.values())
summary=[]
for j,n in enumerate(['4621']+names):
    for label,ds,i in [('手套',hands.values(),2),('照片',data,1)]:
        cnt=Counter((r[i],r[i+1+j]) for r in ds)
        summary.append([n,label,*[cnt[a,b] for a in ['PASS','NG'] for b in ['PASS','NG','待複核']]])
print(summary)
save('總表.csv','方案 單位 合格放行 合格誤判 合格複核 NG漏放 NG攔截 NG複核',summary)
for r in hands.values():
    if r[2]=='NG' or r[3]!=r[4] or r[3]!=r[5] or r[3]!=r[6]:print(r[:7],np.round(r[7:11],3))
