"""Infactory public 10-clip manifest, without assuming the source camera FPS.

The primary test uses all images as independent inputs. The sequence runs are
sensitivity tests only. Their 25/30 Hz clocks are assumptions, not metadata.
"""
from __future__ import annotations

import argparse
import collections
import csv
import time
from pathlib import Path

import cv2 as cv

from common import CACHE,OUT,RAW,SOCCER,file_hash,guard,load,save
from football.analysis import Pipeline,settings
from football.net import Vision

TAG="proball"
BASE=RAW/TAG


def frame_files():
    manifest=load(OUT/"proball-inputs.json")
    records=collections.defaultdict(dict)
    for relative,e in manifest.items():
        if not relative.endswith(".jpg"):
            continue
        part=Path(relative).stem
        key,idx=part.rsplit("_",1)
        i=int(idx)
        if i in records[key]:
            raise ValueError("duplicate frame")
        records[key][i]=(RAW/relative,e["digest"])
    if len(records)!=10 or sum(map(len,records.values()))!=1450:
        raise ValueError("only the documented frame list is eligible")
    return records


def inputs(files):
    images=[]
    hashes=[]
    original=None
    for i in range(len(files)):
        path,expected=files[i]
        if file_hash(path)!=expected:
            raise ValueError((i,"image changed"))
        img=cv.imread(str(path),cv.IMREAD_COLOR)
        h,w=img.shape[:2]
        if original and original!=(w,h):
            raise ValueError("size changed mid-clip")
        scale=min(1,1280/w,800/h)
        width,height=[2*round(z*scale/2)for z in (w,h)]
        original=(w,h)
        images.append(cv.resize(img,(width,height),interpolation=cv.INTER_CUBIC))
        hashes.append(expected)
    return images,original,hashes


def ticks(n,rate,assumed):
    if not assumed:
        yield from ((i,0.) for i in range(n))
    else:
        # Last nominal PTS at or before the tick.
        for k in range((n*rate+assumed-1)//assumed):
            yield k*assumed//rate,round(k/rate,4)


def replay(images,net,mode,assumed):
    n=len(images)
    rate=net.fps
    cfg=settings(dict(mode=mode,ocr=False),n/assumed if assumed else 1.)
    seq=Pipeline(cfg,net)if assumed else None
    frames=[]
    for i,t in ticks(n,rate,assumed):
        h,w=images[i].shape[:2]
        app=seq or Pipeline(cfg,net)
        f=app.observe(t,images[i])
        b=f["b"]
        point=[b[0]/w,b[1]/h,b[2],b[3]]if b else None
        frames.append(dict(i=i,t=t,state=f["state"],n=len(f["p"]),mapped=f["map"],ball=point))
    return frames


def run(modes,assumptions):
    start=time.monotonic()
    cv.setNumThreads(1)
    rev=guard(TAG,[*list((SOCCER/"src/football").glob("*.py")),*(SOCCER/"models").glob("*.onnx"),Path(__file__)])
    docs=frame_files()
    start_at=lambda key:(len(docs[key]),key)
    for mode in modes:
        net=None
        for key in sorted(docs,key=start_at):
            images=None
            for assumed in assumptions:
                target=CACHE/f"{TAG}-{mode}-{assumed}"/(key+".json")
                if target.exists():
                    known=load(target)
                    if known["impl"]!=rev or known["hashes"]!=[docs[key][i][1]for i in range(len(docs[key]))]:
                        raise ValueError("changed source or algorithm")
                    continue
                if net is None:
                    net=Vision(mode,cpu=True)
                if images is None:
                    images,(w,h),hashes=inputs(docs[key])
                frames=replay(images,net,mode,assumed)
                save(target,dict(impl=rev,key=key,width=w,height=h,n=len(images),mode=mode,assumed=assumed,
                                 hashes=hashes,frames=frames))
                print("finished",key,mode,assumed,len(frames),sum(bool(q["ball"])for q in frames),
                      round(time.monotonic()-start,1),flush=True)
            del images


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--modes",nargs="+",choices=("standard","detail"),default=("standard","detail"))
    cli.add_argument("--assume",type=int,nargs="+",choices=(0,25,30),default=(0,25,30))
    args=cli.parse_args()
    run(args.modes,args.assume)

