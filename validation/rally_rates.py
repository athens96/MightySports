"""Cap frame rate inside the production file reader, with an independent session per run."""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import replace
import time

import cv2 as cv

from common import HERE, RAW, CACHE, OUT, load, save, guard, file_hash
from courts.session import Networks, analyse_clip
from nba import court_session
import rally

TAG="rally-speeds"
CAPS=(15,5,10,20,30,60)


def signature():
    rev=rally.revision()
    mark=guard(TAG,[HERE/"rally_rates.py",HERE/"RALLY_RATES.md",HERE/"rally.py",
                    HERE/"racket_seal.json",HERE/"racket_review.json"])
    return dict(application=rev, diagnostic=mark, reference=rally.SEAL)


def dest(i,cap):
    return CACHE/TAG/str(i)/f"{cap}.json"


def collect(loaded, history):
    frames=loaded["frames"]
    at={q["t"]:q for q in frames}
    assert len(at)==len(frames)
    result=history(dict(loaded,name="tennis"))
    actions=[];exchange=[]
    for e in result["actions"]:
        assert e["known"]>=e["t"] and e["t"] in at and e["known"] in at
        if e["kind"] in ("stroke","serve"):
            p,=[v for v in at[e["t"]]["players"] if v["id"]==e["id"]]
            assert p["x"] is not None
            side="near" if p["x"]<11.885 else "far"
            actions.append(dict(kind=e["kind"],t=e["t"],known=e["known"],side=side,id=e["id"],scene=e["scene"]))
        if e.get("exchange"):
            exchange.append(e)
    return dict(config=loaded["config"],frames=frames,actions=actions,exchange=exchange,
                kinds=dict(Counter(e["kind"]for e in result["actions"])))


def validate(data,info,cap,revision):
    assert data["signature"]==revision and data["file"]==info["digest"]
    assert data["cap"]==data["config"]["fps"]==cap
    ids=[round(r["t"]*info["fps"]) for r in data["frames"]]
    assert 0==ids[0] and ids[-1]<info["n"] and ids==sorted(set(ids))
    assert all(abs(i-s["t"]*info["fps"])<.16 for i,s in zip(ids,data["frames"],strict=True))
    assert abs(len(ids)-min(1.,cap/info["fps"])*info["n"])<=2
    if cap==60:
        assert ids==list(range(info["n"]))
    return ids


def compute(info,cap,nets,history,sig):
    cv.setRNGSeed(7)
    cfg=replace(rally.config(info["corners"]),fps=float(cap))
    out=analyse_clip(RAW/info["file"],cfg,nets=nets)
    assert abs(out["fps"]-info["fps"])<.001
    doc=dict(signature=sig,file=info["digest"],cap=cap,**collect(out,history))
    validate(doc,info,cap,sig)
    return doc


def run():
    p=argparse.ArgumentParser()
    p.add_argument("--ids",nargs="+",type=int)
    p.add_argument("--caps",nargs="+",type=int,choices=CAPS,default=CAPS)
    args=p.parse_args()
    signature_value=signature()
    clips=rally.manifest()
    ids=args.ids or list(clips)
    assert set(ids)<=clips.keys()
    cv.setNumThreads(1)
    nets=Networks()
    start=time.monotonic()
    with court_session()as history:
        for cap in args.caps:
            for i in ids:
                filename=dest(i,cap)
                info=clips[i]
                if filename.is_file():
                    doc=load(filename)
                else:
                    doc=compute(info,cap,nets,history,signature_value)
                    save(filename,doc)
                validate(doc,info,cap,signature_value)
                print(i,cap,len(doc["frames"]),len(doc["actions"]),len(doc["exchange"]),round(time.monotonic()-start,1),flush=True)
    assert signature()==signature_value


if __name__=="__main__":
    run()
