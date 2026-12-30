"""TACDEC 2024 (doi:10.1145/3625468.3652166). Run official application modes, no scene labels."""
from __future__ import annotations
from collections import Counter
import argparse
import time
from zipfile import ZipFile

import cv2 as cv

from common import CACHE,HERE,SOCCER,guard,load,save,file_hash
from football.analysis import run
from football.net import Vision
import tac_source as source

import tac_clock

TAG="tac-input-v2"
MODES={"standard":6,"detail":10}
STATES=("play","repeat","black","frozen","close","off")
ACTIONS=("pass","turnover","shot")


def revision():
    return guard(TAG,[HERE/f for f in ("tac_run.py","tac_clock.py","tac_source.py","TACDEC.md")]+
                 sorted((SOCCER/"src/football").glob("*.py"))+
                 sorted((SOCCER/"models").glob("*.onnx")))


def path(r,mode):
    return CACHE/TAG/mode/(r["key"]+".json")


def check(doc,row,mode,rev):
    if doc["clip"]!=row or doc["revision"]!=rev or doc["mode"]!=mode:
        raise ValueError("stale pipeline")
    res=doc["result"]
    hz=MODES[mode]
    frames=res["frames"]
    n=tac_clock.observed(row["n"],hz)
    cfg=res["settings"]
    info=res["info"]
    if (cfg["mode"]!=mode or cfg["ocr"] or cfg["shirts"] or cfg.get("pose","off")!="off"
            or cfg.get("skip") or cfg["start"] or cfg["end"]!=row["duration"]):
        raise ValueError("wrong run settings")
    if (not res["complete"] or res["fps"]!=hz or len(frames)!=n or
           (info["sampleWidth"],info["sampleHeight"])!=(1280,720)):
        raise ValueError(("incomplete samples",row["key"],len(frames),n))
    for j,q in enumerate(frames):
        if abs(q["t"]-j/hz)>.000051 or q["state"] not in STATES:
            raise ValueError("bad time or unknown state")
    stamps={f["t"]for f in frames}
    for e in res["events"]:
        if e["type"] not in ACTIONS or e["t"] not in stamps:
            raise ValueError(("unknown event",e))
        if e.get("known",e["t"]) not in stamps or e.get("known",e["t"])<e["t"]:
            raise ValueError("unknown confirmation time")
    states=Counter(f["state"] for f in frames)
    assert res["summary"]["play"]==states["play"]


def read(row,mode,rev):
    d=load(path(row,mode))
    check(d,row,mode,rev)
    return d["result"]


def observe(row,mode,stream,nets,rev):
    with source.temporary(stream,row["key"],row["digest"])as (p,_):
        cv.setRNGSeed(7)
        result=run(p,dict(mode=mode,ocr=False,shirts=False,pose="off"),vision=nets)
    item=dict(clip=row,mode=mode,result=result,revision=rev)
    check(item,row,mode,rev)
    save(path(row,mode),item)
    return item["result"]


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--mode",nargs="+",choices=MODES,default=list(MODES))
    cli.add_argument("--year",type=int,nargs="+",choices=[2021,2022],default=[2021,2022])
    cli.add_argument("--only",nargs="+")
    args=cli.parse_args()
    cv.setNumThreads(1)
    stamp=revision()
    rows=[r for r in source.sources()if r["year"]in args.year]
    if args.only and not set(args.only)<={r["key"]for r in rows}:
        raise ValueError("unknown clip")
    started=time.monotonic()
    with ZipFile(source.VIDEOS)as stream:
        source.media(stream)
        for mode in args.mode:
            model=None
            for j,row in enumerate(rows,1):
                if args.only and row["key"]not in args.only:
                    continue
                p=path(row,mode)
                if p.is_file():
                    read(row,mode,stamp)
                    continue
                if model is None:
                    model=Vision(mode,cpu=True)
                q=observe(row,mode,stream,model,stamp)
                print(mode,j,row["year"],row["key"],len(q["frames"]),q["summary"]["play"],
                      len(q["events"]),round(time.monotonic()-started,2),flush=True)
    assert stamp==revision()


if __name__=="__main__":
    main()

