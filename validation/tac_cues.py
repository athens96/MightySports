"""Independent replay cues from the same decoded pixels. Kassab et al. doi:10.1145/3625468.3652166."""
from __future__ import annotations
import argparse
from collections import Counter
import os
import time
from zipfile import ZipFile

import cv2 as cv
import numpy as np

from common import CACHE,HERE,SOCCER,guard
from football.media import decode,probe
import tac_source as source

import tac_clock

TAG="tac-cues-v2"
ARMS=("middle","edge","combined")
HZ=6
COLUMNS={"middle":6*8*12,"edge":2*4*16*12}
PARTS=("fit","tune","test")


def groups():
    data=source.sources()
    early=sorted({q["game"]for q in data if q["year"]==2021})
    group={k:[]for k in PARTS}
    if len(early)!=70:
        raise ValueError("game split")
    for q in data:
        name="test"if q["year"]==2022 else "fit"if q["game"] in early[:50] else "tune"
        group[name].append(q)
    if [len(group[k])for k in PARTS]!=[69,23,333]:
        raise ValueError("clip split")
    ids=[{r["game"]for r in group[k]} for k in PARTS]
    if list(map(len,ids))!=[50,20,176]or len(set.union(*ids))!=246:
        raise ValueError("match leakage")
    return group


def revision():
    return guard(TAG,[HERE/f for f in ("tac_cues.py","tac_clock.py","TAC_CUES.md","TACDEC.md","tac_source.py")]+
                      [SOCCER/"src/football/media.py"])


def path(row):
    return CACHE/TAG/(row["key"]+".npz")


def channels(bgr,before):
    b,g,r=cv.split(bgr)
    gray=cv.cvtColor(bgr,cv.COLOR_BGR2GRAY)
    sat=cv.subtract(cv.max(cv.max(b,g),r),cv.min(cv.min(b,g),r))
    field=(g.astype(np.int16)>r.astype(np.int16)+6)&(g.astype(np.int16)>b.astype(np.int16)+5)
    edge=cv.convertScaleAbs(cv.Laplacian(gray,cv.CV_16S))
    local=cv.absdiff(gray,cv.blur(gray,(13,13)))
    delta=cv.absdiff(bgr,before).max(axis=2)
    return np.stack((gray,sat,field.astype(np.uint8)*255,edge,local,delta,
                     (gray>=185).astype(np.uint8)*255,(gray<52).astype(np.uint8)*255,
                     (delta>18).astype(np.uint8)*255,(delta<4).astype(np.uint8)*255,
                     ((delta<8)&(edge>25)).astype(np.uint8)*255,(edge>40).astype(np.uint8)*255),axis=2)


def pool(image,rows,cols):
    height,width,planes=image.shape
    return image.reshape(rows,height//rows,cols,width//cols,planes).mean((1,3),dtype=np.float32).ravel()


def transform(image,past):
    img=cv.resize(image,(320,180),interpolation=cv.INTER_AREA)
    feat=channels(img,img if past is None else past)
    mid=pool(feat[36:144],6,8)
    edge=np.r_[pool(feat[:36],4,16),pool(feat[-36:],4,16)]
    return img,mid,edge


def analyse(row,stream,sig):
    results=[]
    past=None
    with source.temporary(stream,row["key"],row["digest"]) as (p,_):
        info=probe(p)
        for i,(t,frame)in enumerate(decode(p,info,HZ,0.,info["duration"])):
            if abs(t-i/HZ)>.000051 or frame.shape!=(720,1280,3):
                raise ValueError("wrong source frame")
            past,a,b=transform(frame,past)
            results.append((a,b))
    return dict(signature=sig,sha=row["digest"],**{key:np.stack(m)for key,m in
                zip(("middle","edge"),zip(*results,strict=True),strict=True)})


def check(r,d,sig):
    if str(d["signature"])!=sig or str(d["sha"])!=r["digest"]:
        raise ValueError("wrong image features")
    n=tac_clock.observed(r["n"],HZ)
    for k,c in COLUMNS.items():
        a=d[k]
        if not (a.shape==(n,c) and a.dtype==np.float32 and np.all((a>=0)&(a<=255))):
            raise ValueError(("wrong clip",r["key"],a.shape,n))


def read(r,sig):
    with np.load(path(r),allow_pickle=False)as z:
        data=dict(z)
    check(r,data,sig)
    return data


def run():
    cli=argparse.ArgumentParser()
    cli.add_argument("--part",nargs="+",choices=PARTS,default=PARTS)
    args=cli.parse_args()
    cv.setNumThreads(1)
    sig=revision()
    parts=groups()
    t=time.monotonic()
    with ZipFile(source.VIDEOS)as z:
        source.media(z)
        for name in args.part:
            for j,row in enumerate(parts[name],1):
                f=path(row)
                if f.exists():
                    read(row,sig)
                    continue
                q=analyse(row,z,sig)
                check(row,q,sig)
                f.parent.mkdir(exist_ok=True,parents=True)
                temp=f.with_suffix(".partial")
                with temp.open("wb")as stream:
                    np.savez_compressed(stream,**q)
                os.replace(temp,f)
                if j==1 or not j%10 or j==len(parts[name]):
                    print(name,j,len(parts[name]),row["key"],len(q["edge"]),round(time.monotonic()-t,2),flush=True)
    if revision()!=sig:
        raise ValueError("method changed")


if __name__=="__main__":
    run()

