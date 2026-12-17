from precision_train import *
import pickle
from pathlib import Path
dest=ROOT/'public/models/precision-v3'
dest.mkdir(exist_ok=True)
heads={}
for item in ITEMS:
 name,mode,t,m=pickle.load(open(OUT/'candidate'/(item+'.pkl'),'rb'))
 ks,ratio,w,b,local,style=m
 heads[item]=dict(name=name,threshold=t,ks=ks,ratio=ratio,w=w.tolist(),b=b,
   local=[dict(ks=k,w=v.tolist(),b=c) for k,v,c in local],
   style=dict(w=style[0].tolist(),b=style[1]) if style else None)
(dest/'heads.json').write_text(json.dumps(heads),encoding='utf8')
import torch
import torchvision.models as tv
import timm
torch.set_num_threads(2)
for name in ['efficient','dino']:
 if name=='efficient':
  model=tv.efficientnet_b0(weights=tv.EfficientNet_B0_Weights.DEFAULT)
  model.classifier=torch.nn.Identity()
 else:model=timm.create_model('vit_small_patch14_dinov2.lvd142m',pretrained=True,num_classes=0,img_size=224)
 model=model.cpu().eval()
 with torch.inference_mode():
  torch.onnx.export(model,torch.zeros(1,3,224,224),str(dest/(name+'.onnx')),input_names=['image'],output_names=['features'],opset_version=17,dynamo=False)
 print(name,'exported',flush=True)
