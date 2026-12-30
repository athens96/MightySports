"""Candidate features from real stills only. Do not read any annotation file here."""
from __future__ import annotations
import hashlib
from contextlib import contextmanager
import os
import time
from zipfile import ZipFile
import numpy as np
import cv2 as cv

import diamond_data as data
from common import CACHE,HERE,OUT,guard,save

TAG="diamond-features"
WIDTH,HEIGHT=1280,720
MAX=480
ANGLE=np.arange(12)*np.pi/6
RADII=(3,6,9,12,16,21)
COORDS=np.array([WIDTH,HEIGHT])
PLANES=2*9*9+6*len(RADII)*2+6+4


def images():
    # A photo without a ball task has neither COCO nor YOLO metadata.
    return [q for q in data.records()if any(k in q["sources"]for k in ("yolo","coco"))]


@contextmanager
def reader():
    with ZipFile(data.Y)as y,ZipFile(data.C)as c:
        def decode(row):
            name="coco" if "coco" in row["sources"]else "yolo"
            z=c if name=="coco"else y
            raw=z.read(row["sources"][name]["key"])
            if hashlib.sha256(raw).hexdigest()!=row["sha"]:
                raise ValueError("unpaired bytes")
            img=cv.imdecode(np.frombuffer(raw,np.uint8),cv.IMREAD_COLOR|cv.IMREAD_IGNORE_ORIENTATION)
            if img is None or img.ndim!=3:
                raise ValueError("unreadable photo")
            return img
        yield decode


def circle(img,x,y,r):
    a=np.clip(x[:,None]+np.rint(r*np.cos(ANGLE)).astype(int),0,WIDTH-1)
    b=np.clip(y[:,None]+np.rint(r*np.sin(ANGLE)).astype(int),0,HEIGHT-1)
    return img[b,a]


def centers(gray,sat):
    low=cv.GaussianBlur(gray,(9,9),1.9)
    color=cv.GaussianBlur(sat,(7,7),2.)
    shade=low.astype(np.float32)-.34*color.astype(np.float32)
    diff=cv.GaussianBlur(shade-cv.blur(shade,(31,31)),(9,9),3.)
    r=diff+.14*low+.02*cv.blur(shade,(9,9))
    active=(r>=cv.dilate(r,np.ones((13,13),np.uint8)))&(low>78)&(r>=19)
    y,x=np.nonzero(active)
    outside=[np.sort(circle(shade,x,y,dist))[:,8]for dist in (10,15,19)]
    boost=shade[y,x]-np.min(outside,axis=0)
    center=np.clip(1.-((x/WIDTH-.5)**2+(y/HEIGHT-.455)**2)*5,0,1)
    score=.42*r[y,x]+.42*boost+8*center
    ids=np.argsort(-score,kind="stable")[:MAX]
    return x[ids],y[ids]


def patches(plane,x,y):
    gx,gy=np.meshgrid(np.arange(-12,13,3),np.arange(-12,13,3))
    a=np.clip(x[:,None]+gx.flatten(),0,WIDTH-1)
    b=np.clip(y[:,None]+gy.flatten(),0,HEIGHT-1)
    grid=plane[b,a].astype(np.float32)
    series=[grid]
    for r in RADII:
        points=circle(plane,x,y,r).astype(np.float32)
        ordered=np.sort(points)
        series += [ordered[:,[0,3,8,11]],points.mean(axis=1,keepdims=True),points.std(axis=1,keepdims=True)]
    center=plane[y,x].astype(np.float32)
    series.append(np.column_stack([center,center-grid.mean(axis=1),grid.std(axis=1)]))
    return np.hstack(series)


def describe(img):
    if img.shape[:2]!=(HEIGHT,WIDTH):
        img=cv.resize(img,(WIDTH,HEIGHT),interpolation=cv.INTER_LINEAR)
    gray=cv.cvtColor(img,cv.COLOR_BGR2GRAY)
    sat=cv.cvtColor(img,cv.COLOR_BGR2HSV)[:,:,1]
    hist=cv.resize(gray,(32,18),interpolation=cv.INTER_AREA)
    x,y=centers(gray,sat)
    if not len(x):
        return hist,np.empty((0,2),np.int32),np.empty((0,PLANES),np.float32)
    linear=patches(cv.GaussianBlur(gray,(5,5),1.1),x,y)
    chromatic=patches(cv.GaussianBlur(sat,(5,5),1.1),x,y)
    u=x/WIDTH;v=y/HEIGHT
    design=np.hstack([linear,chromatic,np.column_stack([u,v,np.abs(u-.5),np.abs(v-.45)])]).astype(np.float32)
    if design.shape!=(len(x),PLANES)or not np.isfinite(design).all():
        raise ValueError("feature count")
    return hist,np.column_stack([x,y]).astype(np.int32),design


def destination(row):
    return CACHE/TAG/"observations"/(row["sha"]+".npz")


def check(row,d,version):
    if str(d["sha"])!=row["sha"]or str(d["version"])!=version:
        raise ValueError("changed image")
    loc=d["xy"]
    if not(len(loc)<=MAX and loc.shape==(len(loc),2) and np.all((loc>=0)&(loc<COORDS))
           and d["inputs"].shape==(len(loc),PLANES)and np.isfinite(d["inputs"]).all()):
        raise ValueError("bad geometry")
    assert d["hist"].shape==(18,32)and len(str(d["decoded"]))==64


def read(row,version):
    with np.load(destination(row),allow_pickle=False)as z:
        d=dict(z)
    check(row,d,version)
    return d


def version():
    return guard(TAG,[HERE/f for f in ("diamond_features.py","diamond_data.py","DIAMOND.md")])


def main():
    cv.setNumThreads(1)
    sig=version()
    start=time.monotonic()
    rows=images()
    info=[]
    with reader()as decode:
        for j,row in enumerate(rows,1):
            p=destination(row)
            if p.exists():
                d=read(row,sig)
            else:
                img=decode(row)
                hist,xy,design=describe(img)
                d=dict(sha=row["sha"],version=sig,decoded=hashlib.sha256(img).hexdigest(),shape=img.shape[:2],
                       hist=hist,xy=xy,inputs=design)
                check(row,d,sig)
                p.parent.mkdir(exist_ok=True,parents=True)
                tmp=p.with_suffix(".partial")
                with tmp.open("wb")as f:
                    np.savez(f,**d)
                os.replace(tmp,p)
            info.append(dict(sha=row["sha"],decoded=str(d["decoded"]),split=row["split"],
                         n=len(d["xy"]),h=int(d["shape"][0]),w=int(d["shape"][1])))
            if j%250==0 or j in (1,len(rows)):
                print(j,len(rows),len(d["xy"]),round(time.monotonic()-start,2),flush=True)
    assert sig==version() and len(info)==5539
    save(CACHE/TAG/"manifest.json",info)


if __name__=="__main__":
    main()

