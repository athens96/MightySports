"""Cold-start single-photo tests. Every image is treated as a new video."""
from __future__ import annotations

import csv
import math
import time
from pathlib import Path

import cv2 as cv

from common import CACHE,RAW,SOCCER,OUT,file_hash,guard,load,save,rates,ratio,summarize
from football.analysis import Pipeline,settings
from football.net import Vision
from matchers import assign

BASE=RAW/"boxball"
TAG="soccer-stills"
WIDTH,HEIGHT=1920,1080


def predict():
    version=guard(TAG,[*(SOCCER/"src/football").glob("*.py"),*(SOCCER/"models").glob("*.onnx")])
    frames=sorted((BASE/"images/test").glob("*.jpg"))
    if len(frames)!=396:
        raise ValueError("incomplete image test set")
    cfg=settings(dict(mode="standard",ocr=False),1)
    cv.setNumThreads(1)
    net=None
    start=time.monotonic()
    for i,name in enumerate(frames):
        target=CACHE/TAG/(name.stem+".json")
        digest=file_hash(name)
        if target.is_file():
            cached=load(target)
            if cached["digest"]!=digest or cached["impl"]!=version:
                raise ValueError("changed files")
            continue
        if net is None:
            net=Vision(cfg["mode"],cpu=True)
        img=cv.imread(str(name),cv.IMREAD_COLOR)
        if img.shape!=(HEIGHT,WIDTH,3):
            raise ValueError("dimension mismatch")
        # Same full-frame scale as the file reader. No prior observation and no temporal padding.
        pic=cv.resize(img,(1280,720),interpolation=cv.INTER_CUBIC)
        f=Pipeline(cfg,net).observe(0.,pic)
        b=f["b"]
        chosen=[[float(b[0])/1280,float(b[1])/720,float(b[2])]] if b else []
        raw=sorted([[float(x)/1280,float(y)/720,float(conf)]for x,y,conf,_ in net.ball_candidates(pic)],
                   key=lambda row:-row[2])
        save(target,dict(digest=digest,impl=version,app=chosen,expert=raw[:1],candidates=raw,state=f["state"]))
        if (i+1)%50==0:
            print("through",i+1,round(time.monotonic()-start,1),flush=True)


def compare(refs,positions):
    def distance(center,box):
        x,y,w,h=box
        dx,dy=abs(center[0]-x)*2/w,abs(center[1]-y)*2/h
        return math.hypot(dx,dy)if max(dx,dy)<=1.000001 else math.inf
    pairs=assign([[distance(p,q)for q in refs]for p in positions])
    hits={j for _,j in pairs}
    small={i for i,(_,_,w,h) in enumerate(refs)if max(w*WIDTH,h*HEIGHT)<=16.002}
    return dict(**rates(len(pairs),len(positions),len(refs)),smallHits=len(hits&small),smallRef=len(small),
                hitImage=int(bool(pairs)),anyCall=int(bool(positions)))


def main():
    predict()
    with (BASE/"metadata.csv").open(newline="",encoding="utf-8-sig")as f:
        entries=[row for row in csv.DictReader(f) if row["split"]=="test"]
    seen=set()
    for entry in entries:
        if entry["origin"]!="heldout_match" or entry["label_method"]!="human_review":
            raise ValueError("mixed source")
        name=Path(entry["file_name"]).stem
        if name in seen:
            raise ValueError("duplicated frame")
        seen.add(name)
        source=BASE/"labels/test"/(name+".txt")
        refs=[]
        for s in source.read_text().splitlines():
            if not s.strip():
                continue
            label,x,y,w,h=map(float,s.split())
            if label or not all(0<=d<=1 for d in [x,y,w,h]) or min(w,h)<=0:
                raise ValueError("class or box")
            refs.append([x,y,w,h])
        info=load(CACHE/TAG/(name+".json"))
        result={k:compare(refs,info[k])for k in ("app","expert","candidates")}
        if int(entry["n_balls"])!=len(refs) or int(entry["n_small_balls"])!=result["app"]["smallRef"]:
            raise ValueError((name,refs,entry["n_small_balls"]))
        save(OUT/TAG/(name+".json"),dict(**result,id=name,state=info["state"],labelHash=file_hash(source)))
    tests=[load(f)for f in (OUT/TAG).glob("*.json")]
    if len(seen)!=len(tests)or len(seen)!=396:
        raise ValueError("unexpected output size")
    for key in ("app","expert","candidates"):
        group=[t[key]for t in tests]
        print(key,summarize(group),"empty calls",sum(v["anyCall"]for v in group if not v["ref"]),
              "small",sum(v["smallHits"]for v in group),sum(v["smallRef"]for v in group))


if __name__=="__main__":
    main()

