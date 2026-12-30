"""Run the production basketball reader on full-speed, sparse and synchronized streams."""
from __future__ import annotations
import argparse
import copy
import math
import time

import cv2 as cv

import apidis_raw as src
from common import HERE,CACHE,SOCCER,STUDIO,guard,load,save
from courts.session import Session,analyse_clip
from courts.detector import Networks
from courts.geometry import Settings

TAG="apidis-inference"
STREAMS=("raw","sync")
ORDER=(2,5,1,3,4,6,7)


def config(fps):
    return Settings.from_dict(dict(sport="basketball",mode="auto",camera="fixed",fps=fps))


class Shared:
    """Only per-image model outputs can be reused. Tracking and color state stay independent."""
    def __init__(self,nets):
        self.nets=nets

    def begin(self,image):
        self.image=image
        self.fresh={}

    def predict(self,key,image):
        assert image is self.image and key in ("basketball","rtmo")
        if key not in self.fresh:
            self.fresh[key]=self.nets.predict(key,image)
        return copy.deepcopy(self.fresh[key])


def native(cam,nets,partial=None):
    shared=Shared(nets)
    dense=Session(config(60),shared)
    regular=Session(config(10),shared)
    base=[];sparse=[];ticks=[];next_at=0.
    started=time.monotonic()
    for minute in src.MINUTES:
        ix=src.index(cam,minute)
        for k,us,ms,image in src.frames(cam,minute,ix):
            shared.begin(image)
            t=us/1_000_000
            full=dense.step(image,t)
            base.append(full)
            ticks.append(ms)
            if t>=next_at-1e-6:
                current=regular.step(image,t)
                next_at=(math.floor((t+1e-6)*10)+1)/10
                sparse.append(current)
            if partial and len(base)>=partial:
                return dict(native=base,ten=sparse,times=ticks)
            if len(base)==1 or len(base)%300==0:
                print("native",cam,minute,len(base),len(sparse),round(t,3),round(time.monotonic()-started,1),flush=True)
    return dict(native=base,ten=sparse,times=ticks)


def aligned(cam,nets,partial=None):
    report=analyse_clip(src.proxy(cam),config(25),nets=nets,end=partial/25 if partial else None)
    frames=report["frames"]
    times=src.ps_clock(cam)[:partial]
    if report["fps"]!=25. or [round(q["t"]*1000)for q in frames]!=times:
        raise ValueError(f"unexpected APIDIS reader time base in camera {cam}")
    return dict(sync=frames,times=times)


def run():
    p=argparse.ArgumentParser()
    p.add_argument("--part",choices=STREAMS,nargs="+",default=STREAMS)
    p.add_argument("--cameras",choices=src.CAMERAS,nargs="+",type=int,default=ORDER)
    args=p.parse_args()
    cv.setNumThreads(1)
    paths=[*(STUDIO/"courts").glob("*.py"),STUDIO/"models/basketball-yolox-m-640.onnx",
           STUDIO/"courts/small-ball-v1.json",STUDIO/"web/court-geometry.json",
           SOCCER/"src/football/pose.py",*(SOCCER/"models").glob("*.onnx")]
    signature=guard(TAG,[HERE/"APIDIS.md",HERE/"apidis_run.py",HERE/"apidis_raw.py",*paths])
    nets=Networks()
    start=time.monotonic()
    for part in args.part:
        for cam in args.cameras:
            path=CACHE/TAG/part/f"{cam}.json"
            key=src.run_key(cam,part=="sync")
            if path.is_file():
                d=load(path)
                assert (d["camera"],d["signature"],d["digest"])==(cam,signature,key)
                continue
            print("start",part,cam,round(time.monotonic()-start,2),flush=True)
            output=(native if part=="raw"else aligned)(cam,nets)
            save(path,dict(camera=cam,signature=signature,digest=key,**output))
            print("done",part,cam,len(output["times"]),round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":
    run()
