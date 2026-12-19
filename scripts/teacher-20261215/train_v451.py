"""Train garment presence with arm coverage using the existing MobileNet."""
import os
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"
import json
from pathlib import Path
from precision_roi import ROOT, DATA, OUT, read, Pose, crop, load
from precision_features import Encoder, signals, keys, norm
import cv2
import numpy as np
from scipy.optimize import minimize
from scipy.special import expit

folder = Path.home() / "Desktop/cleanroom-training/v45-public"
cache = folder / "arms-v451-white.npz"
rows = read(DATA / "原始PPT-20區裁切覆核/五項原判核對/逐張判讀.csv")
public = sorted((folder/"male").glob("*.jpg")) + sorted((folder/"female").glob("*.jpg"))
local = sorted((Path.home()/"Desktop/Test1022/Test1022/NG").glob("*.jpg")) + sorted((Path.home()/"Desktop/Test1022/Test1022/OK").glob("*.jpg"))
labels = json.loads((Path.home()/"Desktop/Test1022/Test1022/V43-部位標註.json").read_text(encoding="utf-8"))
public_ids = {2,3,4,10,11,12,15,16,17,19,21,22,23,30,31,32,35,37,39,41,47,54,60,64,68,69,75,76,79,80,81,84,85,88,89,91,95,96,98,29,45,46,51,77}
regions = ["style", "collar", "placket", "armL", "armR"]

def arm_views(im, p):
    h,w = im.shape[:2]
    xy = p[:,:2]
    span = np.linalg.norm(xy[11]-xy[12])
    result = []
    for j in range(2):
        shoulder, wrist = xy[11+j], xy[15+j]
        center = shoulder*.52 + wrist*.48
        size = np.abs(shoulder-wrist) + np.array([.42,.30])*span
        l,t = np.maximum(0,np.floor(center-size/2)).astype(int)
        r,b = np.minimum([w,h],np.ceil(center+size/2)).astype(int)
        assert r-l > 10 and b-t > 10
        view = im[t:b,l:r]
        result.append(cv2.flip(view,1) if j else view)
    return result

if cache.exists():
    data = np.load(cache)
    x, y, groups = data["x"], data["y"], data["groups"]
else:
    pose, encoder = Pose(), Encoder("mobile")
    xs, ys, groups = [], [], []
    sources = [(DATA/"原始照片"/r[1],1,"ppt") for r in rows if r[6]=="合格"]
    sources += [(p,1,"local") for p in local if p.parent.name=="OK" or labels.get(p.name,{}).get("無塵衣")=="PASS"]
    sources += [(public[i],0,"public") for i in sorted(public_ids)]
    commons = Path.home()/"Desktop/cleanroom-training/v451-public"
    sources += [(commons/f"{i}.jpg",0,"commons") for i in [2,4,5] if (commons/f"{i}.jpg").exists()]
    for path, label, group in sources:
        try:
            im=load(path)
            p=pose(im)
            views,_=crop(im,p)
            patches=[views[k] for k in regions[:3]]+arm_views(im,p)
            f=encoder(patches)
            c=norm(np.stack([signals(v) for v in patches]))
            # Match buildPrecisionFeatureMatrix, including per-region color normalization.
            xs.append(norm(np.concatenate([f,c*.45],axis=-1).ravel()))
            ys.append(label)
            groups.append(group)
        except (ValueError, AssertionError, cv2.error):
            continue
    pose.det.close()
    x,y,groups=np.asarray(xs),np.asarray(ys,dtype=bool),np.asarray(groups)
    np.savez_compressed(cache,x=x,y=y,groups=groups)

rng=np.random.default_rng(451)
train=np.ones(len(y),dtype=bool)
for group in ["ppt","local","public"]:
    indices=rng.permutation(np.flatnonzero(groups==group))
    train[indices[:max(1,len(indices)//5)]]=False
xt,yt=x[train],y[train]
weights=np.where(yt,.5/yt.sum(),.5/(~yt).sum())
def loss(v):
    z=xt@v[:-1]+v[-1]
    err=weights*(expit(z)-yt)
    return (np.sum(weights*(np.logaddexp(0,z)-yt*z))+.0002*np.dot(v[:-1],v[:-1])/2,
            np.r_[xt.T@err+.0002*v[:-1],err.sum()])
v=minimize(loss,np.zeros(x.shape[1]+1),jac=True,method="L-BFGS-B",options={"maxiter":250}).x
scores=x[~train]@v[:-1]+v[-1]
report={}
for group in ["ppt","local","public"]:
    mask=groups[~train]==group
    report[group]={"count":int(mask.sum()),"correct":int(((scores>=0)[mask]==y[~train][mask]).sum())}
out=ROOT/"public/models/precision-v451"
out.mkdir(exist_ok=True)
old=json.loads((ROOT/"public/models/precision-v45/presence.json").read_text(encoding="utf-8"))
old["無塵衣"]={"ks":regions,"ratio":.45,"w":v[:-1].tolist(),"b":float(v[-1]),"threshold":0}
(out/"presence.json").write_text(json.dumps(old,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
(out/"evaluation.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
print(report)
