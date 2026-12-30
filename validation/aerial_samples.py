"""Local diagnostic features. This stage never reads the player / ball annotation CSV files."""
from __future__ import annotations
import argparse
import os
import time

import cv2 as cv
import numpy as np
from common import HERE,CACHE,guard
import aerial_frames as source
import aerial_peaks as probe

TAG="aerial-features"


def dest(row):
    return CACHE/TAG/(row["seq"]+".npz")


def version():
    return guard(TAG,[HERE/f for f in ("aerial_peaks.py","aerial_samples.py","aerial_sensor.py","aerial_frames.py",
                                        "AERIAL_CELLS.md","CAMERA_TRAIN.md")])


def build(row,signature):
    pieces=[]
    for k,i,prev,pic in source.pairs(row):
        boxes,image,motion=probe.descriptors(row["camera"],prev,pic)
        pieces.append((np.full(len(boxes),i,dtype=np.int32),boxes,image,motion))
    arrays={k:np.concatenate(v) for k,v in zip(("index","boxes","static","motion"),zip(*pieces,strict=True),strict=True)}
    data=dict(signature=signature,digest=row["digest"],**arrays)
    check(row,data,signature)
    return data


def check(row,data,signature):
    assert str(data["digest"])==row["digest"] and str(data["signature"])==signature
    ids,counts=np.unique(data["index"],return_counts=True)
    assert np.array_equal(ids,source.indices(row)[1]) and max(counts)<=probe.MAXIMUM
    assert np.all(np.diff(data["index"])>=0)
    for k,m in (("boxes",4),("static",378),("motion",126)):
        assert data[k].shape==(int(counts.sum()),m) and np.isfinite(data[k]).all()
    b=data["boxes"]
    assert np.all(b[:,:2]>=0)and np.all(b[:,2:]>0)
    assert np.all((b[:,:2]+b[:,2:])<=[row["width"],row["height"]])


def save_features(row,data):
    p=dest(row)
    p.parent.mkdir(parents=True,exist_ok=True)
    tmp=p.with_suffix(".partial")
    with tmp.open("wb")as stream:
        np.savez_compressed(stream,**data)
    os.replace(tmp,p)


def read(row,signature):
    with np.load(dest(row),allow_pickle=False)as z:
        d=dict(z)
    check(row,d,signature)
    return d


def run():
    cli=argparse.ArgumentParser()
    cli.add_argument("--parts",nargs="+",choices=("learn","tune",*source.SPLITS),default=("learn","tune",*source.SPLITS))
    args=cli.parse_args()
    cv.setNumThreads(1)
    sig=version()
    start=time.monotonic()
    for i,row in enumerate(source.source_list(args.parts),1):
        if dest(row).exists():
            read(row,sig)
            continue
        data=build(row,sig)
        save_features(row,data)
        print(i,row["seq"],len(data["index"]),round(time.monotonic()-start,2),flush=True)
    assert version()==sig


if __name__=="__main__":
    run()

