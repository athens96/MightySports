"""Reapply the optional jersey stage to byte-checked, label-blind inputs."""
from __future__ import annotations

import argparse
import hashlib
from importlib.util import find_spec
from importlib.metadata import version as release
from pathlib import Path
import time

import cv2 as cv

from common import CACHE, HERE, SOCCER, file_hash, guard, load, save
from football.jerseys import ShirtNumbers
import gs_run as app
import gs_source as src

TAG="gamestate-shirts"


def revision():
    name="rapidocr_onnxruntime"
    package=Path(find_spec(name).origin).parent
    if release(name)!="1.4.4":
        raise RuntimeError("reproduce with rapidocr-onnxruntime 1.4.4")
    return guard(TAG,[HERE/p for p in ("GAMESTATE_SHIRTS.md","gs_shirts.py","gs_source.py","gs_run.py")]+[
        SOCCER/"src/football/jerseys.py",package/"config.yaml",package/"models/ch_PP-OCRv4_rec_infer.onnx"])


class Observations(ShirtNumbers):
    def __init__(self,reader):
        super().__init__(reader)
        self.observations=[]

    def vote(self,t,track,side,no,confidence):
        self.observations.append([self.scene,track,t,no])
        return super().vote(t,track,side,no,confidence)


def path(mode,key):
    return CACHE/TAG/mode/(key+".json")


def signature(mode,key,split,rev):
    return dict(mode=mode,clip=key,subset=split,engine=rev,vision=file_hash(app.path(mode,key)))


def process(z,run,reader):
    # Reuse the stateless text recognition session, never a track or pending vote.
    key=run["version"]["clip"]
    numbers=Observations(reader)
    count=0
    for i,h,pix,frame in run["rows"]:
        img,digest=src.read_inputs(z,key,i)
        if digest!=h or hashlib.sha256(img).hexdigest()!=pix:
            raise ValueError(("different input to jersey reader",key,i))
        count+=1
        numbers.step(img,frame)
    return dict(count=count,votes=numbers.observations,hints=numbers.hints),numbers.reader


def read(key,split,mode,rev):
    result=load(path(mode,key))
    if (result["version"]!=signature(mode,key,split,rev)
            or result["count"]!=len(src.ticks(app.MODES[mode]))):
        raise ValueError("wrong input or reader")
    votes={tuple(row)for row in result["votes"]}
    if len(votes)!=len(result["votes"]):
        raise ValueError("duplicate votes")
    for hint in result["hints"]:
        ticks=sorted(set(hint["times"]))
        if len(ticks)<3 or ticks!=hint["times"] or any(b-a<.18-1e-9 for a,b in zip(ticks,ticks[1:])):
            raise ValueError("insufficient distinct times")
        if any((hint["scene"],hint["track"],t,hint["no"])not in votes for t in ticks):
            raise ValueError("proposal without a reading")
    return result


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--split",action="append",choices=src.SPLITS)
    cli.add_argument("--mode",action="append",choices=app.MODES)
    cli.add_argument("--clips",nargs="+")
    opt=cli.parse_args()
    cv.setNumThreads(1)
    rev=revision()
    app_rev=app.version()
    chosen=set()
    reader=None
    start=time.monotonic()
    for split in opt.split or src.SPLITS:
        with src.open_split(split)as(z,names,_digest):
            for key in names:
                if opt.clips and key not in opt.clips:
                    continue
                chosen.add(key)
                for mode in opt.mode or app.MODES:
                    if not path(mode,key).exists():
                        sig=signature(mode,key,split,rev)
                        run=app.read(mode,key,split,app_rev)
                        item,reader=process(z,run,reader)
                        save(path(mode,key),dict(version=sig,**item))
                    row=read(key,split,mode,rev)
                    print(mode,split,key,row["count"],len(row["votes"]),len(row["hints"]),
                          round(time.monotonic()-start,2),flush=True)
    if opt.clips and set(opt.clips)!=chosen:
        raise ValueError("unrecognized clips")
    if revision()!=rev or app.version()!=app_rev:
        raise ValueError("changed program")


if __name__=="__main__":
    main()

