from precision_roi import *
import os,sys
sys.path.insert(0,str(OUT/'deps'))
os.environ.setdefault('HF_HUB_DISABLE_XET','1')
cv2.setNumThreads(2)
keys=sum(PARTS.values(),[])
def norm(v):
    return v/np.maximum(1e-7,np.linalg.norm(v,axis=-1,keepdims=True))
def signals(im):
    im=cv2.resize(im,(64,64))
    y,cr,cb=cv2.split(cv2.cvtColor(im,cv2.COLOR_BGR2YCrCb))
    h,s,v=cv2.split(cv2.cvtColor(im,cv2.COLOR_BGR2HSV))
    skin=(cr>137)&(cr<185)&(cb<129)&(cb>70)&(y>40)
    blue=(h>85)&(h<150)&(s>65)
    dark=y<68
    edge=cv2.Canny(y,45,115)>0
    a=np.stack([skin,blue,dark,edge,(s>60),y/255],-1).astype('float32')
    return np.r_[a.reshape(4,16,4,16,6).mean((1,3)).ravel(),a.mean(1).max(0),a.mean(0).max(0)]
class Encoder:
    def __init__(self,name):
        self.name=name
        if name=='mobile':
            import onnxruntime as ort
            opt=ort.SessionOptions()
            opt.intra_op_num_threads=2
            self.model=ort.InferenceSession(str(ROOT/'public/models/mobilenetv3-small-imagenet1k-v1-features.onnx'),sess_options=opt,providers=['CPUExecutionProvider'])
            self.inp=self.model.get_inputs()[0].name
        else:
            import torch,torchvision.models as tv
            torch.set_num_threads(2)
            self.torch=torch
            self.device='cuda' if torch.cuda.is_available() else 'cpu'
            if name=='resnet':
                model=tv.resnet18(weights=tv.ResNet18_Weights.DEFAULT)
                model.fc=torch.nn.Identity()
            elif name=='efficient':
                model=tv.efficientnet_b0(weights=tv.EfficientNet_B0_Weights.DEFAULT)
                model.classifier=torch.nn.Identity()
            elif name=='dino':
                import timm
                model=timm.create_model('vit_small_patch14_dinov2.lvd142m',pretrained=True,num_classes=0,img_size=224)
            else: raise ValueError(name)
            self.model=model.to(self.device).eval()
    def __call__(self,images):
        x=np.stack([cv2.resize(im,(224,224))[:,:,::-1] for im in images]).astype('float32')/255
        x-=np.float32([.485,.456,.406])
        x/=np.float32([.229,.224,.225])
        x=np.ascontiguousarray(x.transpose(0,3,1,2))
        if self.name=='mobile': return norm(np.stack([self.model.run(None,{self.inp:a[None]})[0].flatten() for a in x]))
        with self.torch.inference_mode():
            return norm(self.model(self.torch.from_numpy(x).to(self.device)).cpu().numpy())
def build(name):
    model=Encoder(name)
    rng=np.random.default_rng(20261216)
    feats=[];colors=[]
    for i in range(1,137):
        views=[load(OUT/'裁切'/k/f'{i:03}.png') for k in keys]
        for j,k in enumerate(keys):
            if k.endswith('R'):views[j]=cv2.flip(views[j],1)
        aug=[]
        for im in views:
            h,w=im.shape[:2]
            mat=cv2.getRotationMatrix2D((w/2,h/2),rng.uniform(-4,4),rng.uniform(.96,1.07))
            mat[:,2]+=rng.uniform(-.03,.03,2)*[w,h]
            v=cv2.warpAffine(im,mat,(w,h),borderMode=cv2.BORDER_REFLECT)
            if rng.random()<.35:v=cv2.GaussianBlur(v,(3,3),.8)
            aug.append(cv2.convertScaleAbs(v,alpha=rng.uniform(.9,1.1),beta=rng.uniform(-6,6)))
        feats.append(model(views+aug).reshape(2,len(keys),-1))
        if name=='mobile':colors.append(np.stack([signals(im) for im in views+aug]).reshape(2,len(keys),-1))
    np.save(OUT/(name+'.npy'),feats)
    if colors:np.save(OUT/'color.npy',colors)
    print(name,np.shape(feats),flush=True)
if __name__=='__main__':
    for name in sys.argv[1:]:build(name)
