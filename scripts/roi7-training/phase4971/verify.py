from trial2 import *
import onnxruntime as ort
def final(s):
 p=fuse(s)
 for i,r in enumerate(rows):
  for j in [5,6]:
   if valid[i] and B[i,j]==2 and r['after'][j].get('estimated') and p[i,j]==1:p[i,j]=2
 return p
def whole(p):
 return np.where([bool(r['issues']) for r in rows],3,np.where((p==1).any(1),1,np.where((p==2).any(1),2,0)))
def write(path,tab):
 with (w/path).open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(tab)
C=np.load(w/'C.npz')
class Export(Net):
 def __init__(self):
  super().__init__();self.register_buffer('base',torch.tensor(np.load(z/'heads.npy')).reshape(7,2,-1))
  self.register_buffer('shoe',torch.tensor(C['weight']).float());self.register_buffer('bias',torch.tensor(C['bias']).float())
 def forward(self,pixels,hist):
  v=super().forward(pixels)
  s=(self.base[:,:,:-1]*v[:,None,:]).sum(2)+self.base[:,:,-1]
  ng=torch.cat([v[5:],2*hist],1)@self.shoe.T+self.bias
  return torch.cat([s[:5],torch.cat([ng,s[5:,1:]],1)],0)
model=Export().eval();out=w/'roi4971.onnx'
torch.onnx.export(model,(torch.zeros(7,160,160,3,dtype=torch.uint8),torch.zeros(2,192)),str(out),opset_version=17,input_names=['pixels','hist'],output_names=['scores'],dynamo=False)
c=ort.SessionOptions();c.intra_op_num_threads=3
sess=ort.InferenceSession(str(out),sess_options=c,providers=['CPUExecutionProvider'])
raw=np.stack([sess.run(None,{'pixels':arr,'hist':h[i*2:i*2+2]})[0] for i,arr in enumerate(a)])
replay=final(raw);expected=q.copy();expected[:]=np.load(z/'scores.npz')['replay'];expected[:,5:,0]=C['full']
assert (replay==final(expected)).all()
after=final(C['cv'])
assert np.array_equal(before[:,:5],after[:,:5])
labs=opts+['重拍']
tab=[['方案','整體','七項相符',*names,'其他五項變動','退化項目']]
for k,p in [('4.9.7',before),*[(n,fuse(np.load(w/(n+'.npz'))['cv'])) for n in 'ABCD'],('E',after),('ONNX全量回測',replay)]:
 line=[k,sum(whole(p)==whole(Y)),(p[valid]==Y[valid]).sum(),*(p[valid]==Y[valid]).sum(0),(p[:,:5]!=before[:,:5]).sum(),((p!=Y)&(before==Y)).sum()]
 print(line);tab.append(line)
write('前後比較.csv',tab)
write('逐張驗證.csv',[['序號','照片','排除組','人工','舊版','新版','依序人工七項','舊七項','新七項','右鞋原始分數','左鞋原始分數']]+[[i+1,Path(r['path']).name,G[i],*[labs[whole(p)[i]] for p in (Y,before,after)],*[' / '.join(labs[n] for n in p[i]) for p in (Y,before,after)],*C['cv'][i,5:,0]] for i,r in enumerate(rows)])
from shutil import copyfile
for i in [130,131,145]:
 dest=w/f'{i+1}_鞋套核對';dest.mkdir(exist_ok=True)
 im=ImageOps.exif_transpose(Image.open(rows[i]['path'])).convert('RGB')
 copyfile(rows[i]['path'],dest/'原圖.jpg')
 for j in [5,6]:crop(i,j,im).save(dest/f'{names[j]}_舊{labs[before[i,j]]}_新{labs[after[i,j]]}.png')
