"""Read each source video at the original PTS, without opening any annotation table."""
from __future__ import annotations
import argparse
import os
import time

import numpy as np
import cv2 as cv

from common import CACHE,HERE,guard
import athlete_video as camera
import aerial_frames as src
import orb_features as vision


TAG="orb-samples"


def revision():
    return guard(TAG,[HERE/f for f in ("orb_features.py","orb_samples.py","ORB.md",
                "athlete_video.py","aerial_frames.py","aerial_peaks.py","aerial_sensor.py")])


def path(row):
    return CACHE/TAG/(row["seq"]+".npz")


def analyse(row,sig):
    groups=[]
    pts=[]
    for i,us,b,a in camera.frames(row):
        xy,k,x,m=vision.describe(row["camera"],b,a)
        groups.append((xy.astype(np.float32),np.arange(len(xy))<k,x,m))
        pts.append((i,us,len(xy)))
    data={name:np.concatenate(items)for name,items in zip(("xy","solo","x","m"),zip(*groups,strict=True),strict=True)}
    return dict(pts=np.array(pts,np.int64),sig=sig,digest=row["digest"],**data)


def check(d,row,sig):
    if str(d["sig"])!=sig or str(d["digest"])!=row["digest"]:
        raise ValueError("feature mismatch")
    ticks,ids=camera.clock(row)
    i,t,n=d["pts"].T
    if not np.array_equal(i,ids) or not np.array_equal(t,ticks[ids]):
        raise ValueError("frame order")
    if not (len(i)==camera.N and 0<n.min() and n.max()<=vision.K*2):
        raise ValueError("counts")
    assert d["solo"].dtype==np.bool_ and d["solo"].shape==(n.sum(),)
    for name,num in (("x",vision.STATIC),("m",vision.MOTION)):
        assert d[name].dtype==np.uint8 and d[name].shape==(n.sum(),num)
    xy=d["xy"]
    assert xy.shape==(n.sum(),2) and np.all(xy>=0) and np.all(xy<[row["width"],row["height"]])
    assert not d["m"][:n[0]].any()
    a=0
    for c in n:
        group=d["solo"][a:a+c]
        assert group[0] and group.sum()<=vision.K and np.all(group[:-1]>=group[1:])
        a+=c


def persist(d,row):
    p=path(row)
    p.parent.mkdir(parents=True,exist_ok=True)
    tmp=p.with_suffix(".partial")
    with tmp.open("wb")as f:
        np.savez_compressed(f,**d)
    os.replace(tmp,p)


def read(row,sig):
    with np.load(path(row),allow_pickle=False)as f:
        d=dict(f)
    check(d,row,sig)
    return d


def chunks(d):
    a=0
    for i,t,n in d["pts"]:
        yield int(i),int(t),slice(a,a+n)
        a+=n


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--part",nargs="+",choices=camera.SUBSETS,default=camera.SUBSETS)
    args=p.parse_args()
    cv.setNumThreads(1)
    start=time.monotonic()
    sig=revision()
    rows=src.source_list(args.part)
    for j,r in enumerate(rows,1):
        if not path(r).is_file():
            d=analyse(r,sig)
            check(d,r,sig)
            persist(d,r)
        d=read(r,sig)
        print(j,len(rows),r["seq"],len(d["xy"]),round(time.monotonic()-start,2),flush=True)
    assert sig==revision()


if __name__=="__main__":
    main()

