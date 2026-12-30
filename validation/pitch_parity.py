"""Preflight for the independent HRNet tensor reader. Published images, no event labels."""
from __future__ import annotations

import argparse
from collections import Counter
import gc
import time

import cv2 as cv
import numpy as np
import torch
from torch.nn import functional as F

import camera_inventory as marks
from pitch_heat import FrozenMaps, WEIGHTS, checkpoint, require
from common import HERE,OUT,file_hash,guard,load,save

TAG="mark-parity"
SAMPLES=range(8)


def version():
    return guard(TAG,[HERE/n for n in ("pitch_heat.py","pitch_parity.py","CAMERA_INPUT.md")])


def report(device):
    return OUT/TAG/(device+".json")


def align(q,r):
    require(q.shape==r.shape and q.shape[1:]==(3,) and np.isfinite(q).all()and np.isfinite(r).all(),"peak arrays")
    n=len(q)
    # Unordered pair is allowed for line endpoints.
    if n==46:
        q=q.reshape(-1,2,3)
        r=r.copy().reshape(-1,2,3)
        def d(v):return np.linalg.norm(v[:,:,:2]-q[:,:,:2],axis=2).sum(axis=1)
        swap=d(r[:,::-1])<d(r)
        r[swap]=r[swap,::-1].copy()
        q,r=q.reshape(n,3),r.reshape(n,3)
    strong=q[:,2]>=(.3434 if n==57 else .7867)
    other=r[:,2]>=(.3434 if n==57 else .7867)
    difference=np.linalg.norm(q[:,:2]-r[:,:2],axis=1)
    return dict(all=n,strong=int(strong.sum()),both=int((strong&other).sum()),switch=int((strong!=other).sum()),
                near=int(np.sum(strong&(difference<=5))),same=int(np.sum(strong&(difference==0))),
                qerror=float(np.abs(q[:,2]-r[:,2]).sum()))


@torch.inference_mode()
def layer_check(plain):
    # Compare each fused operation to direct inference with the original running moments.
    raw=checkpoint(plain.name)
    errors=[]
    torch.manual_seed(18831)
    for layer,(weight,bias)in plain.filters.items():
        if layer=="head.0.3":continue
        bn=layer.replace("conv","bn")if "conv"in layer else layer[:-1]+"1"
        sample=torch.randn(1,weight.shape[1],5,5)
        x=F.conv2d(sample,raw[layer+".weight"],raw.get(layer+".bias"))
        y=F.batch_norm(x,raw[bn+".running_mean"],raw[bn+".running_var"],raw[bn+".weight"],raw[bn+".bias"])
        z=F.conv2d(sample,weight,bias)
        errors.append(float((y-z).abs().max()/(1+y.abs().max())))
    require(len(errors)==306 and max(errors)<.0001,"batch normalization fusion")
    return dict(tested=len(errors),maxError=max(errors))


def check(name,images,device):
    probe=FrozenMaps(name,compact=False)
    layers=layer_check(probe)
    torch.manual_seed(81937)
    tensor=torch.rand((1,3,68,116))
    direct=probe.tensor(tensor)
    fast=FrozenMaps(name,compact=True)
    err=float(torch.max(torch.abs(direct-fast.tensor(tensor))))
    require(err<.0001,"split head")
    del fast
    gc.collect()
    start=time.monotonic()
    standard=[probe.points(frame)for frame in images]
    del probe
    gc.collect()
    run=FrozenMaps(name,device=device,half=device=="mps",compact=True)
    check=[run.points(frame)for frame in images]
    rows=[align(q,r)for q,r in zip(standard,check,strict=True)]
    again=[align(q,run.points(frame))for q,frame in zip(check,images,strict=True)]
    del run
    if device=="mps":torch.mps.empty_cache()
    a,b=Counter(),Counter()
    for row in rows:a.update(row)
    for row in again:b.update(row)
    require(a["strong"] and a["near"]/a["strong"]>.9 and b["near"]==b["strong"],"image drift")
    print(name,err,dict(a),dict(b),round(time.monotonic()-start,1),flush=True)
    return dict(layers=layers,head=err,reference=a,repeat=b,images=rows)


def run(device):
    cv.setNumThreads(1)
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    items=marks.read("train",marks.version())
    with marks.archive("train")as z:
        images=[marks.input_image(z,"train",items[n])[:,:,::-1].copy()for n in SAMPLES]
    result={name:check(name,images,device)for name in WEIGHTS}
    output=dict(version=version(),device=device,torch=torch.__version__,hashes=[items[n]["hash"]for n in SAMPLES],
                data=file_hash(marks.INDEX),weights=WEIGHTS,checks=result)
    save(report(device),output)


def verify(device):
    row=load(report(device))
    require(row["version"]==version() and row["data"]==file_hash(marks.INDEX) and
            row["device"]==device and row["torch"]==torch.__version__ and row["weights"]==WEIGHTS,
            "preflight changed")
    return row


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--device",choices=("cpu","mps"),default="mps"if torch.backends.mps.is_available()else"cpu")
    run(cli.parse_args().device)

