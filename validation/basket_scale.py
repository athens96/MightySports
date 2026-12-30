"""Locked two-size experiment and independent E-BARD pass through the court reader."""
from __future__ import annotations

import argparse
import copy
import math
from pathlib import Path
import re
import time
from zipfile import ZipFile

import cv2 as cv
import numpy as np

import basket_close as origin
from common import HERE,SOCCER,STUDIO,OUT,CACHE,RAW,file_hash,guard,load,save
from courts.detector import Networks, nms
from courts.tracking import BallTracker
from courts.geometry import Settings
from courts.session import Session

KEY="basket-scale"
DATA=RAW/"ebi/all.zip"
SHA="4b0a5ef8fd25565714e6b36a7020bc68b1cc2765afdc82a3b3d7a099e5c2ab81"
STUDIES=("near","remote","test","valid","train")
CELLS=("auto","expanded","shrunk","joined")
NAME=r"[a-z]{2,4}-vs-[a-z]{2,4}-[0-9]{10}_[0-9]{6}\.jpg"


def shrink(image):
    h,w=image.shape[:2]
    s=256/max(h,w)
    a,b=round(w*s),round(h*s)
    x,y=(640-a)//2,(640-b)//2
    bg=np.full((640,640,3),114,np.uint8)
    cv.resize(image,(a,b),dst=bg[y:y+b,x:x+a])
    return cv.dnn.blobFromImage(bg),s,(x,y)


class Double(origin.Diagnostic):
    def __init__(self,nets):
        super().__init__(nets)
        self.selector=None
        self.shape=None

    def predict(self,key,image):
        h,w=image.shape[:2]
        if self.shape is None:
            self.shape=image.shape
        assert image.shape==self.shape
        if key!="basketball":
            return super().predict(key,image)
        if self.rows is None:
            base=super().predict(key,image)
            players=[b for b in base if b.kind!="ball"]
            original=[b for b in self.alt if b.kind=="ball"]
            tensor,scale,offset=shrink(image)
            result=self.nets._get(key).run(None,{"images":tensor})[0][0]
            extra=origin.raw_balls(result,scale,offset,(w,h),.21)
            self.lookup=dict(auto=base,expanded=self.alt,shrunk=players+nms(extra,.48),
                             joined=players+nms(original+extra,.48))
        return copy.deepcopy(self.lookup[self.selector])


class Passive(BallTracker):
    """Record copies of candidate centers and first-frame size check, never change selection."""
    def update(self,image,t,shot,boxes,people):
        assert t==0 and self.prev is None
        h,w=image.shape[:2]
        typical=np.median([q.box.height for q in people])if people else h*.18
        limit=min(typical,h*.65)*.42
        self.candidates=[
            [q.center[0]/w,q.center[1]/h,q.score,bool(q.width>=1 and q.height>=1
              and math.sqrt(q.width*q.height)<=limit)]
            for q in boxes if q.kind=="ball"and q.source=="yolox"]
        return super().update(image,t,shot,boxes,people)


def trial(nets,image,prior=None):
    cfg=lambda mode:Settings.from_dict(dict(sport="basketball",mode=mode,camera="follow"))
    inspection=Double(nets)
    out={}
    controls=None
    for cell in CELLS:
        inspection.selector=cell
        session=Session(cfg("auto"),inspection)
        session.balls=Passive(session.cfg)
        observation=session.step(image,0.)
        if controls is None:
            controls=observation["players"]
        assert controls==observation["players"]
        rec=origin.packet(observation)
        if prior and cell in ("auto","expanded"):
            assert prior[cell]==rec
        out[cell]=dict(**rec,candidates=session.balls.candidates)
    if not prior:
        detail=Session(cfg("detail"),nets).step(image,0.)
        out.update(detail=origin.packet(detail),tracks=dict(auto=controls,detail=detail["players"]))
    return out


def ebi_names(z,study):
    root=f"coco/{study}/"
    names=sorted(k[len(root):] for k in z.namelist() if k.startswith(root)and k.endswith(".jpg"))
    assert len(names)==len(set(names))==(1440 if study=="train"else 180)
    assert all(re.fullmatch(NAME,k)for k in names)
    return names


def frames(study):
    if study=="near":
        yield from origin.originals()
    elif study=="remote":
        with ZipFile(origin.deep.FILE)as z:
            info=origin.deep.inventory(z)
            for r in load(CACHE/"instant-reference.json"):
                path=info[r["stamp"]]["stems"][r["camera"]]
                yield str(r["stamp"]),origin.deep.decode(z,path+"_0.png",cv.IMREAD_COLOR)
    else:
        with ZipFile(DATA)as z:
            for name in ebi_names(z,study):
                info=z.getinfo(f"coco/{study}/"+name)
                assert info.file_size<=6_000_000
                image=cv.imdecode(np.frombuffer(z.read(info),dtype="u1"),cv.IMREAD_COLOR)
                assert image.shape==(720,1280,3)
                yield name,image


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--part",nargs="+",choices=STUDIES,default=STUDIES)
    p.add_argument("--limit",type=int)
    args=p.parse_args()
    if set(args.part)&{"test","train","valid"}:
        assert file_hash(DATA)==SHA
    paths=[*(STUDIO/"courts").glob("*.py"),STUDIO/"models/basketball-yolox-m-640.onnx",
           STUDIO/"courts/small-ball-v1.json",SOCCER/"src/football/pose.py",*(SOCCER/"models").glob("*.onnx")]
    version=guard(KEY,[HERE/Path(__file__).name,HERE/"SCALE.md",HERE/"deep.py",HERE/"basket_close.py",*paths])
    cv.setNumThreads(1)
    nets=Networks()
    start=time.monotonic()
    for study in args.part:
        old={"near":origin.CLOSE,"remote":origin.REMOTE}.get(study)
        for i,(name,image)in enumerate(frames(study),1):
            if args.limit and i>args.limit:
                break
            fname=name.replace("/","_")+".json"
            path=CACHE/KEY/study/fname
            prior=load(CACHE/old/fname)if old else None
            if prior:
                assert prior["name"]==name
            digest=prior["digest"]if prior else SHA
            if path.exists():
                olddoc=load(path)
                assert (name,digest,version)==(olddoc["name"],olddoc["digest"],olddoc["version"])
                continue
            h,w=image.shape[:2]
            row=trial(nets,image,prior)
            save(path,dict(name=name,w=w,h=h,digest=digest,version=version,**row))
            if i==1 or i%20==0 or i in (70,364):
                print(study,i,round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    main()
