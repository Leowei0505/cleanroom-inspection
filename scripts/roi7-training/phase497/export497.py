from run import *
import onnxruntime as ort
class Export(Net):
 def __init__(self):
  super().__init__();self.register_buffer('w',torch.tensor(np.load(z/'heads.npy')).reshape(7,2,-1))
 def forward(self,x):
  v=super().forward(x)
  return (self.w[:,:,:-1]*v[:,None,:]).sum(2)+self.w[:,:,-1]
net=Export().eval()
torch.onnx.export(net,torch.zeros(7,160,160,3,dtype=torch.uint8),str(z/'roi497.onnx'),opset_version=17,input_names=['pixels'],output_names=['scores'],dynamo=False)
c=ort.SessionOptions();c.intra_op_num_threads=3
s=ort.InferenceSession(str(z/'roi497.onnx'),sess_options=c,providers=['CPUExecutionProvider'])
x=np.load(z/'inputs.npy').reshape(165,7,160,160,3)
pred=np.stack([s.run(None,{'pixels':a})[0] for a in x])
print('diff',abs(pred-np.load(z/'scores.npz')['replay']).max())
np.save(z/'onnx.npy',pred)
