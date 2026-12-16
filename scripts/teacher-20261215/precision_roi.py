"""Shared offline cropper. All coordinates use EXIF-oriented source pixels."""
from pathlib import Path
import csv,json
import numpy as np
import cv2
ROOT=Path(__file__).resolve().parents[2]
DATA=Path.home()/'Desktop/無塵一新版本'
OLD=DATA/'原始PPT-20區裁切覆核'
OUT=DATA/'精準裁切-v3'
OUT.mkdir(exist_ok=True)
PARTS={'頭套':['cap','fringe','earL','earR'],'口罩':['mask','nose'],'手套':['wristL','wristR','handL','handR'],'鞋套':['shoeL','shoeR'],'無塵衣':['style','collar','placket']}
def read(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.reader(f))[1:]
def save(name,rows):
    with (OUT/name).open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(rows)
def load(p):
    return cv2.imdecode(np.fromfile(p,np.uint8),cv2.IMREAD_COLOR)
class Pose:
    def __init__(self):
        import mediapipe as mp
        from mediapipe.tasks import python
        from mediapipe.tasks.python import vision
        self.mp=mp
        self.det=vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
            base_options=python.BaseOptions(model_asset_path=str(ROOT/'public/models/pose_landmarker_lite.task')),num_poses=4))
    def __call__(self,im):
        h,w=im.shape[:2]
        thumb=cv2.resize(im,(round(w*1024/max(w,h)),round(h*1024/max(w,h))),interpolation=cv2.INTER_AREA)
        result=self.det.detect(self.mp.Image(image_format=self.mp.ImageFormat.SRGB,data=cv2.cvtColor(thumb,cv2.COLOR_BGR2RGB)))
        poses=[np.array([[k.x*w,k.y*h,k.visibility] for k in p]) for p in result.pose_landmarks]
        if not poses:raise ValueError('no pose')
        return max(poses,key=lambda p:np.linalg.norm(p[11,:2]-p[12,:2])/(1+abs(p[0,0]/w-.5)))
def crop(im,p):
    h,w=im.shape[:2]
    xy=p[:,:2]
    s=(xy[11]+xy[12])/2
    hip=(xy[23]+xy[24])/2
    span=np.linalg.norm(xy[11]-xy[12])
    eyes=(xy[2]+xy[5])/2
    nose=xy[0]
    e=np.clip(np.linalg.norm(xy[2]-xy[5]),span*.17,span*.29)
    center=eyes*.6+nose*.4
    boxes={}
    def add(k,pt,dx,dy):
        x,y=pt
        box=max(0,round(x-dx/2)),max(0,round(y-dy/2)),min(w,round(x+dx/2)),min(h,round(y+dy/2))
        assert box[2]-box[0]>10 and box[3]-box[1]>10
        boxes[k]=box
    add('cap',eyes-[0,.94*e],3.48*e,2.85*e)
    add('fringe',eyes-[0,.67*e],2.46*e,1.39*e)
    add('nose',[nose[0],eyes[1]+.41*e],1.91*e,1.30*e)
    add('mask',center+[0,.68*e],2.51*e,1.95*e)
    neck=s.copy()
    neck[0]=s[0]*.65+eyes[0]*.35
    add('style',neck+[0,.16*span],1.36*span,.96*span)
    add('collar',neck+[0,.055*span],.85*span,.73*span)
    add('placket',neck+.28*(hip-s),.49*span,.62*(hip[1]-s[1]))
    for j,side in enumerate('LR'):
        ear=xy[7+j]
        add('ear'+side,[ear[0]+(.19 if j==0 else -.19)*e,eyes[1]+.57*e],1.27*e,2.87*e)
        wrist=xy[15+j]
        tips=xy[[17+j,19+j,21+j]].mean(0)
        v=tips-wrist
        norm=np.linalg.norm(v)
        direction=v/max(norm,1)
        # Search along the forearm for the top boundary of a saturated blue/purple glove.
        guess=wrist+.11*span*direction
        if p[15+j,2]<.8 and v[1]>0:guess[1]+=.09*span
        steps=np.linspace(-.23,.32,36)
        perp=np.array([-direction[1],direction[0]])
        pts=guess+span*(steps[:,None,None]*direction+np.linspace(-.08,.08,15)[None,:,None]*perp)
        patch=cv2.remap(im,pts.astype('float32'),None,cv2.INTER_LINEAR)
        H,S,V=cv2.split(cv2.cvtColor(patch,cv2.COLOR_BGR2HSV))
        blue=((H>92)&(H<156)&(S>65)&(V>35)).mean(1)
        delta=blue[4:]-blue[:-4]
        if delta.max()>.48:guess=guess+steps[delta.argmax()+2]*span*direction
        bent=(wrist[1]-xy[13+j,1])<.36*span or v[1]<0
        if bent:
            guess=(guess+wrist)/2
        size=(.83 if bent else .55)*span
        add('wrist'+side,guess,size,size)
        add('hand'+side,guess+.16*span*direction,(.94 if bent else .76)*span,(.97 if bent else .82)*span)
        shoe=xy[[27+j,29+j,31+j]]
        add('shoe'+side,(shoe.min(0)+shoe.max(0))/2+[0,.05*span],max(.50*span,np.ptp(shoe[:,0])+.25*span),max(.60*span,np.ptp(shoe[:,1])+.27*span))
    return {k:im[t:b,l:r] for k,(l,t,r,b) in boxes.items()},boxes
def prepare():
    det=Pose()
    index=[['頁碼','原圖','項目','部位','左','上','右','下','路徑']]
    poses={}
    for row in read(OLD/'原始判讀.csv')[::5]:
        i,n=row[:2]
        im=load(DATA/'原始照片'/n)
        p=det(im)
        poses[n]=p.tolist()
        images,boxes=crop(im,p)
        for item,keys in PARTS.items():
            for k in keys:
                path=OUT/'裁切'/k/(i.zfill(3)+'.png')
                path.parent.mkdir(parents=True,exist_ok=True)
                cv2.imencode('.png',images[k])[1].tofile(path)
                index.append([i,n,item,k,*boxes[k],path.relative_to(OUT)])
    assert len(index)==2041
    save('取景索引.csv',index)
    (OUT/'pose.json').write_text(json.dumps(poses))
    det.det.close()
if __name__=='__main__':prepare()
