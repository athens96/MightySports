"""Frozen image-only inference for the public single-view PnLCalib tensors.

No source from a model repository is imported. The encoder follows the standard
HRNet-W48 resolution pyramid. Tensor names below are the published state-dict
interface. The linear half-resolution head can be evaluated in two smaller parts.
See CAMERA_INPUT.md for credits, scope, architecture and validation.
"""
from __future__ import annotations

import numpy as np
import torch
from torch.nn import functional as F

from common import OUT,RAW,load,file_hash

WEIGHTS={
    "SV_kp":"7ea78fa76aaf94976a8eca428d6e3c59697a93430cba1a4603e20284b61f5113",
    "SV_lines":"d72f4ed71734a2e3df9fa084f666e9b8adaef21bf69bac8952d6d3f970ff7455"
}


def require(value,reason):
    if not value:raise ValueError("Pitch landmarks: "+reason)


def checkpoint(name):
    path=RAW/"pnl"/name
    doc=load(OUT/"pnl-inputs.json")["pnl/"+name]
    require(doc["size"]==path.stat().st_size and WEIGHTS[name]==doc["digest"]==file_hash(path),
            "unrecognized published weights")
    require(not torch.serialization.get_unsafe_globals_in_checkpoint(path),"unexpected checkpoint type")
    state=torch.load(path,map_location="cpu",weights_only=True,mmap=True)
    require(len(state)==1839 and all(isinstance(v,torch.Tensor)for v in state.values()),"tensor count")
    require(state["head.0.3.weight"].shape==((58 if name=="SV_kp"else 24),784,1,1),"channel count")
    return state


def affine(state,layer,batch):
    w=state[layer+".weight"]
    b=state.get(layer+".bias",torch.zeros(w.shape[0]))
    if batch:
        scale=state[batch+".weight"]/torch.sqrt(state[batch+".running_var"]+1e-5)
        w=w*scale[:,None,None,None]
        b=(b-state[batch+".running_mean"])*scale+state[batch+".bias"]
    return w,b


class FrozenMaps:
    def __init__(self,name,device="cpu",half=False,compact=True):
        require(device in ("cpu","mps"),"expected CPU or MPS")
        self.device=device
        self.dtype=torch.float16 if half else torch.float32
        self.name=name
        self.compact=compact
        self.filters={}
        weights=checkpoint(name)
        accounted=set()
        for k,w in weights.items():
            if w.ndim!=4:continue
            layer=k.removesuffix(".weight")
            if layer=="head.0.3":
                bn=None
            elif "conv"in layer:
                bn=layer.replace("conv","bn")
            else:
                require(layer.endswith(".0"),"unknown residual branch "+layer)
                bn=layer[:-1]+"1"
            accounted.add(k)
            if layer+".bias"in weights:accounted.add(layer+".bias")
            if bn:
                accounted.update(bn+"."+suffix for suffix in ("weight","bias","running_mean","running_var",
                                  "num_batches_tracked"))
            kernel,bias=affine(weights,layer,bn)
            kernel=kernel.contiguous(memory_format=torch.channels_last).to(device=device,dtype=self.dtype)
            self.filters[layer]=(kernel,bias.to(device=device,dtype=self.dtype))
        require(accounted==set(weights),"unused tensors")
        if compact:
            w,_=self.filters["head.0.0"]
            self.coarse,self.skip=(z.contiguous(memory_format=torch.channels_last)for z in w.split([720,64],dim=1))

    def layer(self,x,prefix,stride=1):
        k,b=self.filters[prefix]
        return F.conv2d(x,k,b,stride,k.shape[-1]//2)

    def encode(self,image):
        skip=self.layer(image,"conv1",2)
        x=F.relu(self.layer(F.relu(skip),"conv2",2))
        for j in range(4):
            prefix="layer1."+str(j)
            residual=x if j else self.layer(x,prefix+".downsample.0")
            for n in (1,2,3):
                x=self.layer(x,prefix+".conv"+str(n))
                if n<3:x=F.relu(x)
            x=F.relu(x+residual)
        return skip,x

    def tower(self,x,prefix):
        for j in range(4):
            path=prefix+"."+str(j)
            middle=F.relu(self.layer(x,path+".conv1"))
            x=F.relu(x+self.layer(middle,path+".conv2"))
        return x

    def resize(self,x,ref):
        return F.interpolate(x,size=ref.shape[-2:],mode="bilinear",align_corners=False)

    def exchange(self,input_list,prefix):
        features=[self.tower(z,f"{prefix}.branches.{i}")for i,z in enumerate(input_list)]
        targets=[]
        for i,reference in enumerate(features):
            total=None
            for j,value in enumerate(features):
                name=f"{prefix}.fuse_layers.{i}.{j}"
                if j>i:
                    value=self.resize(self.layer(value,name+".0"),reference)
                elif j<i:
                    for k in range(i-j):
                        value=self.layer(value,f"{name}.{k}.0",2)
                        if k+1<i-j:value=F.relu(value)
                total=value if total is None else total+value
            targets.append(F.relu(total))
        return targets

    def heat(self,x,skip):
        # Nearest-neighbour replication commutes with a 1x1 convolution.
        if self.compact:
            y=F.conv2d(x,self.coarse,self.filters["head.0.0"][1])
            y=F.interpolate(y,scale_factor=2,mode="nearest")
            y+=F.conv2d(skip,self.skip)
        else:
            x=F.interpolate(x,scale_factor=2,mode="nearest")
            y=self.layer(torch.cat((x,skip),1),"head.0.0")
        logits=self.layer(torch.relu_(y),"head.0.3")
        return (logits.softmax(1)if self.name=="SV_kp"else logits.sigmoid())[:,:-1]

    @torch.inference_mode()
    def tensor(self,img):
        require(img.ndim==4 and img.shape[:2]==(1,3)and img.shape[-2]%4==img.shape[-1]%4==0,"resolution")
        skip,x=self.encode(img.contiguous(memory_format=torch.channels_last).to(device=self.device,dtype=self.dtype))
        parts=[F.relu(self.layer(x,"transition1.0.0")),F.relu(self.layer(x,"transition1.1.0.0",2))]
        for stage,n in enumerate((1,4,3),2):
            if stage>2:
                parts.append(F.relu(self.layer(parts[-1],f"transition{stage-1}.{stage-1}.0.0",2)))
            for j in range(n):
                parts=self.exchange(parts,f"stage{stage}.{j}")
        x=torch.cat([parts[0],*(self.resize(z,parts[0])for z in parts[1:])],1)
        return self.heat(x,skip)

    @torch.inference_mode()
    def points(self,rgb):
        require(rgb.shape==(540,960,3)and rgb.dtype==np.uint8,"input image")
        pixels=torch.from_numpy(np.ascontiguousarray(rgb)).permute(2,0,1)[None].float()/255.
        heat=self.tensor(pixels)[0]
        n=heat.shape[0]
        # Independent peak readout: strongest point, or two well-separated endpoints per line.
        count=1 if self.name=="SV_kp"else 2
        w=heat.shape[-1]
        response=heat.reshape(n,-1)
        y=torch.arange(heat.shape[1],device=heat.device)
        x=torch.arange(w,device=heat.device)
        results=[]
        for i in range(count):
            score,loc=response.max(1)
            v=loc//w
            u=loc%w
            results.append(torch.stack((u.float()*2,v.float()*2,score.float()),-1))
            if i+1<count:
                suppress=((x[None,None,:]-u[:,None,None])**2+(y[None,:,None]-v[:,None,None])**2)<=12**2
                response=response.masked_fill(suppress.reshape(n,-1),0)
        return torch.stack(results,dim=1).cpu().numpy().reshape((-1,3))

