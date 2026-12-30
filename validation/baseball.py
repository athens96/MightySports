"""Independent evaluation of baseball-vision's three-frame detector on recorded pitches.

We never invent adjacent images or assume unknown frame intervals when testing the flight tracker.
"""
from __future__ import annotations
import collections
import json
import math
import re
import subprocess
from pathlib import Path
from zipfile import ZipFile

import cv2 as cv
import numpy as np
import onnxruntime as ort

from common import BASEBALL,CACHE,HERE,OUT,RAW,file_hash,guard,load,save,rates,summarize

ENGINE=BASEBALL/"engine"
DATA=next((RAW/"basepitch").glob("*.zip"))
TAG="pitch"
HEIGHT,WIDTH=540,960


def inventory(z):
    slots={}
    for name in z.namelist():
        if not name.endswith(".jpg"):
            continue
        m=re.fullmatch(r"(test|val|train)/images/(video\d+_(?:img)?)(\d+)\.jpg",name)
        if not m:
            raise ValueError(name)
        key=m[1],m[2],int(m[3])
        if key in slots:
            raise ValueError("non-unique index")
        slots[key]=name
    if len(slots)!=608:
        raise ValueError("expected 608 original photos")
    return slots


def prepare(z,name):
    img=cv.imdecode(np.frombuffer(z.read(name),np.uint8),cv.IMREAD_COLOR)
    if img.shape!=(512,512,3):
        raise ValueError((name,img.shape))
    plane=np.zeros((1,3,544,960),dtype="f4")
    # Equivalent to RGBA -> planar BGR float in planes(), after whole-frame resampling.
    plane[0,:,:HEIGHT]=cv.resize(img,(WIDTH,HEIGHT),interpolation=cv.INTER_LINEAR).transpose(2,0,1)/np.float32(255)
    return plane


def predict(z,files):
    version=guard(TAG,[ENGINE/"ball.onnx",ENGINE/"field.mjs",ENGINE/"ball-net.mjs"])
    dest=CACHE/(TAG+".json")
    digest=file_hash(DATA)
    if dest.exists():
        prior=load(dest)
        if (prior["impl"],prior["digest"])!=(version,digest):
            raise ValueError("stale cache")
        return prior["predictions"]
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=2
    opts.inter_op_num_threads=1
    opts.add_session_config_entry("session.intra_op.allow_spinning","0")
    net=ort.InferenceSession(str(ENGINE/"ball.onnx"),opts,providers=["CPUExecutionProvider"])
    assert [p.name for p in net.get_inputs()]==["before","now","after"]
    cv.setNumThreads(1)
    predictions={}
    with subprocess.Popen(["node",str(HERE/"peaks.mjs"),str(ENGINE/"ball-net.mjs")],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE)as proc:
        previous={}
        for (part,video,n),name in sorted(files.items()):
            triple=[files.get((part,video,n+i))for i in (-1,0,1)]
            if not all(triple):
                predictions[name]=None
                continue
            previous={fn:(previous[fn] if fn in previous else prepare(z,fn))for fn in triple}
            heat,=net.run(["heat"],{k:previous[f] for k,f in zip(["before","now","after"],triple,strict=True)})
            if heat.size!=272*480 or not np.isfinite(heat).all():
                raise ValueError("heat map shape")
            proc.stdin.write(heat.astype("<f4",copy=False).tobytes())
            proc.stdin.flush()
            predictions[name]=json.loads(proc.stdout.readline())
            if len(predictions)%50==0:
                print("through",len(predictions),flush=True)
        proc.stdin.close()
        if proc.wait(timeout=20):
            raise RuntimeError("postprocessing")
    save(dest,dict(impl=version,digest=digest,predictions=predictions))
    return predictions


def score(z,files,pred):
    rows=[]
    for (part,video,n),name in sorted(files.items()):
        txt=z.read(name.replace("images/","labels/").replace(".jpg",".txt")).decode()
        tag,x,y,w,h=map(float,txt.split())
        if tag!=0 or not (0<x<1 and 0<y<1 and 0<w<1 and 0<h<1):
            raise ValueError("not a single ball")
        peaks=pred[name]
        if peaks is None:
            rows.append(dict(split=part,seq=video,frame=n,available=False))
            continue
        errors=[((p["x"]/WIDTH-x)*512,(p["y"]/HEIGHT-y)*512)for p in peaks]
        inside=[abs(a)<=w*256 and abs(b)<=h*256 for a,b in errors]
        err=math.hypot(*errors[0])if errors else None
        rows.append(dict(split=part,seq=video,frame=n,available=True,width=w*512,height=h*512,
                         peaks=len(peaks),anyHit=any(inside),error=err,confidence=peaks[0]["score"]if peaks else None,
                         **rates(int(bool(inside and inside[0])),int(bool(peaks)),1)))
    return rows


def main():
    with ZipFile(DATA)as z:
        files=inventory(z)
        pred=predict(z,files)
        rows=score(z,files,pred)
    for part in ("test","val","train"):
        group=[q for q in rows if q["split"]==part]
        valid=[q for q in group if q["available"]]
        result=dict(split=part,total=len(group),eligible=len(valid),anyHits=sum(q["anyHit"] for q in valid),
                    **summarize(valid))
        print(result)
        save(OUT/TAG/(part+".json"),dict(**result,tests=group))


if __name__=="__main__":
    main()

