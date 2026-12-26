from pathlib import Path
import torch,torchvision as tv,torch.nn.functional as F
import numpy as np,cv2,csv,json,time,subprocess,sys,hashlib
from PIL import Image
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits
from collections import Counter
torch.set_grad_enabled(False)
torch.set_num_threads(4)
cv2.setNumThreads(1)
threadpool_limits(limits=2,user_api='blas')
d=Path.home()/'Desktop'
out=d/'ROI7_全七項驗收'
out.mkdir(exist_ok=True)
root=d/'第四階段_4.1-4.3_ROI7檢查'
src=next((d/'2026-12-15').glob('*原始檔案'),None)
def read(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.reader(f))[1:]
def write(name,h,rows):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows([h.split(),*rows])
if '--local' not in sys.argv:
    groups={r[0]:r[4] for r in read(d/'第四階段_4.4_PASS特徵庫'/'明細.csv')}
    rows=read(root/'ROI.csv')
    truth={(k,int(f[:2])-1):y for k,f,_,y,*_ in rows}
    files={(k,int(f[:2])-1):root/'01_逐張七框'/k/f for k,f,*_ in rows}
    keys=sorted(groups)
    assert len(keys)==136 and len(truth)==952 and len(set(groups.values()))==25
net=tv.models.mobilenet_v3_small(weights='IMAGENET1K_V1').features.eval()
def rgb(p):
    with Image.open(p) as im:return np.array(im.convert('RGB'))
def emb(xs):
    x=torch.from_numpy(np.stack([cv2.resize(u,(160,160)) for u in xs])).permute(0,3,1,2).float()/255
    x=(x-torch.tensor([.485,.456,.406])[None,:,None,None])/torch.tensor([.229,.224,.225])[None,:,None,None]
    a=net[:5](x);b=net[5:9](a);c=net[9:](b)
    return F.normalize(torch.cat([F.normalize(t.mean((2,3))) for t in (a,b,c)],1)).numpy()
def lighting(u,m):
    mul=[[1,1,1],[.65]*3,[1.25]*3,[1.12,1,.83],[.85,1,1.13],[1]*3][m]
    if m==5:return cv2.imdecode(cv2.imencode('.jpg',cv2.GaussianBlur(u,(5,5),1),[1,55])[1],1)
    return cv2.transform(u,np.diag(np.float32(mul))) if m else u
def train():
    ids=sorted(files)
    x=[rgb(files[z]) for z in ids]
    feats=[]
    for m in [0,1,2,3,4,5]:
        feats.append(np.concatenate([emb([lighting(u,m) for u in x[j:j+32]]) for j in range(0,len(x),32)]))
    feats=np.stack(feats)
    np.save(out/'features.npy',feats)
    ext=rgb(d/'ROI7_4621'/'Hand_male_both_sides.jpg')
    bare=emb(np.hsplit(ext[:,:ext.shape[1]//2*2],2))
    models={}
    for g in sorted(set(groups.values()))+['DEPLOY']:
        # Entire photo is excluded from fitting if any ROI is NG.
        tr=[j for j,(k,i) in enumerate(ids) if groups[k]!=g and truth[k,i]=='PASS' and all(truth[k,l]!='NG' for l in range(7))]
        assert all(groups[ids[j][0]]!=g for j in tr)
        y=np.array([ids[j][1] for j in tr])
        ws=[];bs=[]
        for i in range(7):
            pos=[3,4] if i in (3,4) else [5,6] if i in (5,6) else [i]
            yy=np.isin(y,pos)
            # Balanced training against alternate body regions and bare hands.
            use=np.where(yy | np.isin(y,([5,6] if i in (3,4) else [3,4] if i>=5 else [0,1,2,3,4,5,6])))[0]
            X=feats[:,np.array(tr)[use]].reshape(-1,feats.shape[-1])
            Y=np.tile(yy[use],len(feats))
            clf=LogisticRegression(C=12,class_weight='balanced',max_iter=300).fit(np.vstack([X,np.tile(bare,(12,1))]),np.r_[Y,np.zeros(24)])
            ws.append(clf.coef_[0]);bs.append(clf.intercept_[0])
        models[g]=(np.array(ws),np.array(bs))
    np.savez(out/'heads.npz',**{k:np.c_[a,b] for k,(a,b) in models.items()})
def classify(images,model,estimated,vec=None):
    logits=(model[:,:-1]*(emb(images) if vec is None else vec)).sum(1)+model[:,-1]
    prob=1/(1+np.exp(-logits))
    # Estimate channel gain on the gown. Only the color checks use the correction.
    reference=np.percentile(cv2.resize(images[2],(64,64)).reshape(-1,3),80,axis=0)
    gain=np.clip([193,190,173]/np.maximum(reference,1),.65,1.85)
    pred=[];extra=[]
    for i,im in enumerate(images):
        u=cv2.transform(cv2.resize(im,(128,128)),np.diag(gain))
        r,g,b=cv2.split(u.astype(float))
        blue=(b-r>25)&(b-g>8)
        ratio=blue.mean()
        p='PASS' if prob[i]>=.5 else 'NG'
        guard=False
        if i in (3,4):
            mask=cv2.morphologyEx(((b-r>20)&(b-g>7)).astype('uint8'),cv2.MORPH_CLOSE,np.ones((3,3),np.uint8))
            cs=cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]
            if cs:
                c=max(cs,key=cv2.contourArea);area=cv2.contourArea(c)
                fill=cv2.drawContours(np.zeros_like(mask),[c],0,1,-1)
                def gap(m):return ((np.diff(np.pad(m.astype(int),((0,0),(1,0))),axis=1)==1).sum(1)>=2).mean()
                inside=cv2.erode(mask,np.ones((7,7),np.uint8))>0
                edges=cv2.Canny(cv2.GaussianBlur(cv2.cvtColor(u,cv2.COLOR_RGB2GRAY),(5,5),1),24,60)>0
                density=edges[inside].mean() if inside.any() else 0
                cyan=((g-r>30)&(b-g>10)).mean()
                hue=np.median((g-r)[blue]/(b-r)[blue]) if blue.any() else 0
                guard=area>3200 and area/max(1,cv2.contourArea(cv2.convexHull(c)))>.83 and max(gap(fill),gap(fill.T))<=.18 and hue>.58 and cyan>.25
                if prob[i]<.5 and prob[i]>=.20 and (area<3200 or gap(fill)>.18 or area/max(1,cv2.contourArea(cv2.convexHull(c)))<.85):
                    p='PASS'
                if guard and prob[i]<.95:p='NG'
            # White gloves: neutral foreground plus multiple separated projections.
            if .35<=prob[i]<.5 and ratio<.05:
                raw=cv2.resize(im,(128,128))
                gray=cv2.cvtColor(raw,cv2.COLOR_RGB2GRAY)
                _,light=cv2.threshold(gray,0,1,cv2.THRESH_BINARY+cv2.THRESH_OTSU)
                light=cv2.morphologyEx(light,cv2.MORPH_OPEN,np.ones((5,5),np.uint8))
                sat=cv2.cvtColor(raw,cv2.COLOR_RGB2HSV)[:,:,1]
                fingers=(np.diff(np.pad(light.astype(int),((0,0),(1,0))),axis=1)==1).sum(1)
                if light.mean()>.22 and (fingers>=3).mean()>.08 and np.median(sat[light>0])<55:
                    p='PASS'
        if i==0 and ((b-r>45)&(g-r>20)).mean()>.2:p='NG'
        if i>=5 and (ratio<.03 or (ratio<.1 and prob[i]<.98)):p='待複核'
        if estimated[i] and (prob[i]<.98 or (i>=5 and ratio<.03)):p='待複核'
        pred.append(p);extra.append([round(prob[i],5),round(ratio,5),bool(guard)])
    return pred,extra
if __name__=='__main__':
    train()

