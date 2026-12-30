"""Label-blind inference on the official decoded image sequences, with a fresh pipeline for each."""
from __future__ import annotations

import argparse
import hashlib
import time

import cv2 as cv

from common import HERE, SOCCER, CACHE, guard, load, save
from football.analysis import Pipeline, settings
from football.net import Vision
import gs_source as src

TAG = "gamestate-vision"
MODES = {"standard":6, "detail":10}


def version():
    return guard(TAG, [HERE/p for p in ("GAMESTATE.md","gs_source.py","gs_run.py")]
                 + list((SOCCER/"src/football").glob("*.py")) + list((SOCCER/"models").glob("*.onnx")))


def path(mode, key):
    return CACHE/TAG/mode/(key+".json")


def signature(rev, split, mode, key, digest):
    return dict(engine=rev, source=digest, split=split, mode=mode, clip=key, hz=MODES[mode],
                width=src.W, height=src.H, native=src.FPS, n=src.N)


def process(z, desc, model):
    mode=desc["mode"]
    if model.fps != desc["hz"] or not model.cpu:
        raise ValueError("unexpected vision settings")
    pipeline=Pipeline(settings(dict(mode=mode,ocr=False,pose="off",shirts=False),src.N/src.FPS),model)
    if any(pipeline.cfg.get(f) for f in ("ocr","colors","views","region","pose","shirts","skip")):
        raise ValueError("unexpected input")
    rows=[]
    for i,t in src.ticks(model.fps):
        img,digest=src.read_inputs(z,desc["clip"],i)
        footprint=hashlib.sha256(img).hexdigest()
        frame=pipeline.observe(t,img)
        if frame["t"]!=t:
            raise ValueError("sample clock")
        rows.append([i,digest,footprint,frame])
    return dict(version=desc, rows=rows, events=pipeline.game.events)


def verify(d, desc):
    if d["version"]!=desc:
        raise ValueError("model or input mismatch")
    if [(i,q["t"]) for i,_,_,q in d["rows"]]!=src.ticks(desc["hz"]):
        raise ValueError("incomplete clock")
    for i,a,b,q in d["rows"]:
        ids=set()
        if len(a)!=64 or len(b)!=64 or not (len(q["b"]) in (0,4,6)):
            raise ValueError(("wrong data",i))
        for p in q["p"]:
            if len(p) not in (7,9) or p[0] in ids:
                raise ValueError("duplicate or invalid actor")
            ids.add(p[0])
    return d


def read(mode, key, split, rev):
    desc=signature(rev, split, mode, key, src.ids(split)["digest"])
    return verify(load(path(mode,key)),desc)


def run(mode, splits, subset):
    start=time.monotonic()
    rev=version()
    cv.setNumThreads(1)
    detector=None
    chosen=[]
    for split in splits:
        with src.open_split(split) as (z,names,digest):
            print("input",mode,split,len(names),digest[:10],flush=True)
            for key in names:
                if subset and key not in subset:
                    continue
                chosen.append(key)
                target=path(mode,key)
                desc=signature(rev,split,mode,key,digest)
                if not target.exists():
                    detector=detector or Vision(mode,cpu=True)
                    result=verify(process(z,desc,detector),desc)
                    save(target,result)
                data=read(mode,key,split,rev)
                print(mode,split,key,len(data["rows"]),round(time.monotonic()-start,2),flush=True)
    if subset and set(subset)!=set(chosen):
        raise ValueError("requested clips absent from selected splits")
    if rev!=version():
        raise ValueError("analyzer changed")


if __name__=="__main__":
    arg=argparse.ArgumentParser()
    arg.add_argument("--mode", action="append", choices=MODES)
    arg.add_argument("--split", action="append", choices=src.SPLITS)
    arg.add_argument("--clips", nargs="+")
    opt=arg.parse_args()
    for mode in opt.mode or MODES:
        run(mode,opt.split or list(src.SPLITS),opt.clips)

