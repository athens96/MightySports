import sys;sys.path.insert(0,'/tmp/proto/ball')
import torch,onnx
from net import Net
src,dst=sys.argv[1:3]
class M(torch.nn.Module):
    def __init__(s):super().__init__();s.n=Net();s.n.load_state_dict(torch.load(src,map_location='cpu'))
    def forward(s,a,b,c):return torch.sigmoid(s.n(torch.cat([a,b,c],1)))
m=M().eval()
for q in m.modules():
    if isinstance(q,torch.nn.Sequential) and len(q)==3 and isinstance(q[1],torch.nn.BatchNorm2d): torch.ao.quantization.fuse_modules(q,['0','1'],inplace=True)
x=torch.zeros(1,3,544,960)
torch.onnx.export(m,(x,x,x),dst,input_names=['before','now','after'],output_names=['heat'],opset_version=17,dynamo=False)
print(sum(p.numel() for p in m.parameters()),'parameters')
import os;print(os.path.getsize(dst))
