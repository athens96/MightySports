"""Capture changes to the registered camera without changing a prediction."""
from __future__ import annotations

from copy import deepcopy
from pathlib import Path
import tarfile
import json
import argparse
import time

import cv2 as cv
import numpy as np

from common import CACHE, HERE, OUT, SOCCER, file_hash, guard, load, save
from football.analysis import Pipeline, settings
from football.camera import Camera
from football.net import MODES, Vision
from football.game import PlayLog
import broadcast_controls as ctl
from mot import FILE, TAG as MOT, data, members
from mot_detail import DETAIL, revision as original

TAG = "pitch-replay"
CELLS = ("standard-10","standard","detail","detail-6")


def revision():
    return guard(TAG,[Path(__file__), HERE/"MAPPING.md", HERE/"mot.py", HERE/"mot_detail.py",
                      HERE/"broadcast_controls.py",*(SOCCER/"src/football").glob("*.py"),
                      *(SOCCER/"models").glob("*.onnx")])


def copy(m):
    return m.copy() if m is not None else None


class Recorder(Camera):
    def step(self,image,t):
        cut=super().step(image,t)
        self.moving=copy(self.matrix)
        return cut


def as_list(m):
    return None if m is None else m.tolist()


class Shared:
    """The three raw neural outputs at 720p depend only on the source picture.

    Cache one clip only. No player state, calibration, advancement or labels are
    shared by analyses. The previous, uncached frame-by-frame output is required.
    """
    def __init__(self,net,mode,store):
        self.fps,self.kind,uses_ball,self.interval=MODES[mode]
        self.specialist=net.specialist
        if self.kind!=net.kind or self.kind!="football" or not self.specialist or not uses_ball:
            raise ValueError("incompatible networks")
        self.detail=mode=="detail"
        self.source=net
        self.store=store
        self.idx=None

    def run(self,image,method):
        key=(self.idx,method)
        if not self.idx or image.shape!=(720,1280,3):
            raise ValueError("only exact original pictures are comparable")
        if key not in self.store:
            self.store[key]=getattr(self.source,method)(image)
        return deepcopy(self.store[key])

    def people(self,image):
        return self.run(image,"people")

    def ball_candidates(self,image):
        return self.run(image,"ball_candidates")

    def landmarks(self,image):
        return self.run(image,"landmarks")


def base(cell,seq):
    root=(MOT+"-soccer" if cell=="standard" else DETAIL if cell=="detail" else ctl.TAG+"/"+cell)
    return CACHE/root/(seq+".json")


def replay(z,seq,cell,doc,net,store):
    mode,hz=ctl.config(cell)
    proxy=Shared(net,mode,store)
    app=Pipeline(settings(dict(mode=mode,ocr=False),doc["n"]/25),proxy)
    app.camera=cam=Recorder()
    readings=[]
    for (index,at),(idx,before) in zip(ctl.grid(doc["n"],hz),doc["frames"],strict=True):
        if index!=idx or abs(at-before["t"])>1e-7:
            raise ValueError("different source time")
        bits=data(z,f"val/{seq}/img1/{index:06d}.jpg",4*1024*1024)
        image=cv.imdecode(np.frombuffer(bits,dtype="u1"),cv.IMREAD_COLOR)
        proxy.idx=index
        frame=app.observe(at,image)
        if frame!=before and json.loads(json.dumps(frame,allow_nan=False))!=before:
            changes=sorted(k for k in (set(frame)|set(before))if frame.get(k)!=before.get(k))
            raise ValueError(("cannot reproduce",cell,seq,index,changes))
        if frame["map"] and cam.matrix is None:
            raise ValueError("missing camera")
        readings.append(dict(i=index,t=at,scene=frame["scene"],mapped=frame["map"],
                             moving=as_list(cam.moving),matrix=as_list(cam.matrix),
                             checked=cam.checked==at,updated=cam.measured==at))
    recorded=PlayLog()
    for index,row in doc["frames"]:
        recorded.step(deepcopy(row))
    if app.game.events!=recorded.events or app.game.events!=doc.get("events",recorded.events):
        raise ValueError("different events")
    return dict(cameras=readings,events=app.game.events)



def run(limit):
    cv.setNumThreads(1)
    stamp=revision()
    digest=load(OUT / "sportsRoot-inputs.json")["sportsRoot/dataset/val.tar"]["digest"]
    if file_hash(FILE)!=digest:
        raise ValueError("archive changed")
    signatures={cell:original(cell=="detail") if cell in ctl.BASELINES else ctl.revision() for cell in CELLS}
    start=time.monotonic()
    model=None
    with tarfile.open(FILE,"r:") as z:
        for index,seq in enumerate(members()["soccer"][:limit]):
            memory={}
            for cell in CELLS:
                source=base(cell,seq)
                saved=load(source)
                if (saved["digest"],saved["signature"],saved["seq"])!=(digest,signatures[cell],seq):
                    raise ValueError("different baseline")
                dest=CACHE/TAG/cell/(seq+".json")
                meta=dict(input=file_hash(source),revision=stamp,cell=cell,seq=seq)
                if dest.exists():
                    prior=load(dest)
                    if any(prior[k]!=v for k,v in meta.items()):
                        raise ValueError("changed camera inputs")
                    continue
                if model is None:
                    model=Vision("standard",cpu=True)
                print("start",index,cell,seq,flush=True)
                result=replay(z,seq,cell,saved,model,memory)
                save(dest,dict(**meta,**result))
                print("done",index,cell,len(result["cameras"]),round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--limit",type=int,choices=range(1,16),default=15)
    run(cli.parse_args().limit)

