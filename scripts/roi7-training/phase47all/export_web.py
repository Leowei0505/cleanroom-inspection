"""Build the standalone seven-region classifier for ONNX Runtime Web."""
import sys
sys.argv.append('--local')
from model import torch, net, np, out, F

class Seven(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.features = net
        self.register_buffer('heads', torch.from_numpy(np.load(out/'heads.npz')['DEPLOY']).float())

    def forward(self, pixels):
        x = pixels.permute(0,3,1,2).float()/255
        x = (x-torch.tensor([.485,.456,.406])[None,:,None,None])/torch.tensor([.229,.224,.225])[None,:,None,None]
        a = self.features[:5](x)
        b = self.features[5:9](a)
        c = self.features[9:](b)
        v = F.normalize(torch.cat([F.normalize(t.mean((2,3))) for t in (a,b,c)],1))
        return torch.sigmoid((self.heads[:,:-1]*v).sum(1)+self.heads[:,-1])

torch.onnx.export(Seven().eval(), torch.zeros(7,160,160,3,dtype=torch.uint8),
                  'public/models/roi7-classifier.onnx', opset_version=17,
                  input_names=['pixels'],output_names=['prob'],dynamo=False)
