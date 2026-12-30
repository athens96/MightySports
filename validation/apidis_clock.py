"""Check images behind the official raw-to-proxy timestamp mapping without changing any clock."""
from __future__ import annotations

import argparse
from collections import Counter
import time

import cv2 as cv
import numpy as np

import apidis_raw as src
import apidis_reference as labels
from common import CACHE,HERE,guard,load,save

TAG="apidis-image-clock"


def unit_image(image):
    # Compare the same camera. Standardize brightness and contrast after downsampling.
    q=cv.resize(image,(160,120),interpolation=cv.INTER_AREA)
    gray=cv.cvtColor(q,cv.COLOR_BGR2GRAY).astype(np.float32).reshape(-1)
    gray-=gray.mean()
    norm=np.linalg.norm(gray)
    assert norm>0
    return gray/norm


def rank(frame,bank,at):
    scores={i-at:float(frame@bank[i])for i in range(max(0,at-2),min(len(bank),at+3))}
    best=max(scores,key=scores.get)
    gap=scores[0]-max(q for i,q in scores.items()if i)
    # Use only as an optional stricter subset. Never reassign a frame to its nearest look-alike.
    return dict(shift=best,known=bool(scores[0]>=.90 and gap>.00001),
                expected=round(scores[0],7),gap=round(gap,7))


def inspect(cam):
    ref=load(CACHE/labels.TAG/f"{cam}.json")
    sync=labels.clock(ref["sync"])
    ix=src.index(cam,47)
    vectors=[]
    by={}
    for k,us,ms,image in src.frames(cam,47,ix):
        assert ref["ticks"][k]==ms
        by[ms]=k
        vectors.append(unit_image(image))
    raw=np.array(vectors)
    cap=cv.VideoCapture(str(src.proxy(cam)))
    rows=[]
    try:
        for stamp in src.ps_clock(cam):
            ok,target=cap.read()
            assert ok and target.shape==(600,800,3)
            if stamp in sync:
                ms=sync[stamp]["source"]
                rows.append(dict(stamp=stamp,ms=ms,**rank(unit_image(target),raw,by[ms])))
        assert not cap.read()[0]
    finally:
        cap.release()
    assert len(rows)==len(sync)
    count=Counter(r["shift"]for r in rows)
    scores=np.asarray([r["expected"]for r in rows])
    return dict(camera=cam,rows=rows,
                summary=dict(shift={str(k):n for k,n in sorted(count.items())},n=len(rows),peak=count[0],
                             strict=sum(r["known"]for r in rows),distinct=len({r["ms"]for r in rows if r["known"]}),
                             median=round(float(np.median(scores)),5),low=round(float(np.min(scores)),5)))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--cameras",type=int,nargs="+",choices=src.CAMERAS,default=src.CAMERAS)
    args=p.parse_args()
    cv.setNumThreads(1)
    version=guard(TAG,[HERE/"apidis_raw.py",HERE/"apidis_reference.py",HERE/"apidis_clock.py",HERE/"APIDIS.md"])
    start=time.monotonic()
    for cam in args.cameras:
        path=CACHE/TAG/f"{cam}.json"
        if path.exists():
            assert load(path)["version"]==version
            continue
        data=inspect(cam)
        save(path,dict(version=version,**data))
        print(cam,data["summary"],round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":
    main()
