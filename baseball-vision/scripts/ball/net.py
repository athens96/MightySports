import torch,torch.nn as nn,torch.nn.functional as F
def c(i,o,s=1,k=3): return nn.Sequential(nn.Conv2d(i,o,k,s,k//2,bias=False),nn.BatchNorm2d(o),nn.ReLU(inplace=True))
class Net(nn.Module):
    def __init__(s,w=(24,48,96,128)):
        super().__init__();a,b,d,e=w
        s.e1=nn.Sequential(c(9,a,2,5),c(a,a));s.e2=nn.Sequential(c(a,b,2),c(b,b));s.e3=nn.Sequential(c(b,d,2),c(d,d));s.e4=nn.Sequential(c(d,e,2),c(e,e),c(e,d))
        s.d3=nn.Sequential(c(d+d,d),c(d,b));s.d2=nn.Sequential(c(b+b,b),c(b,a));s.d1=nn.Sequential(c(a+a,a),c(a,a));s.out=nn.Conv2d(a,1,1);nn.init.constant_(s.out.bias,-5)
    def forward(s,x):
        a=s.e1(x);b=s.e2(a);d=s.e3(b);e=s.e4(d);u=lambda t:F.interpolate(t,scale_factor=2.,mode='nearest')
        return s.out(s.d1(torch.cat([u(s.d2(torch.cat([u(s.d3(torch.cat([u(e),d],1))),b],1))),a],1)))
