"""Positive anchors from a selected event per clip. Avoid labeling the rest as negatives."""
from __future__ import annotations

import argparse
from collections import Counter
import math

from common import OUT,HERE,guard,load,save,file_hash
import gs_source as src
import gs_match as match
import gs_run as app
import gs_reference as ref

TAG="gamestate-shots"
TYPES={"Shots on target":"on", "Shots off target":"off", "Goal":"line"}
WINDOWS=(.5,1,2,3)


def revision():
    return guard(TAG,[HERE/f for f in ("gs_shots.py","GAMESTATE_SHOTS.md","GAMESTATE.md","gs_source.py",
                                       "gs_match.py","gs_run.py","gs_reference.py")])


def ball_window(film,anchor):
    streak=best=0
    timings=Counter(samples=0,ball=0,ballHit=0,ball5=0,ballGiven=0)
    for t in film:
        if abs(t.number/src.FPS-anchor)>2+1e-9:
            continue
        row=match.ball(t)
        timings["samples"]+=1
        for k in ("ball","ballGiven","ballHit","ball5"):
            timings[k]+=row[k]
        streak=streak+1 if row["ballHit"] else 0
        best=max(best,streak)
    return dict(**timings,streak=best)


def candidate(events,anchor,kind):
    shots=[e for e in events if e["type"]=="shot"]
    if any(e["known"]+1e-6<e["t"] or not math.isfinite(e["known"]+e["t"]) for e in shots):
        raise ValueError("invalid event semantics")
    if kind is None:
        return dict(output=len(shots))
    if kind=="line":
        close=[e for e in shots if -3.000001<=e["t"]-anchor<=1.000001]
        return dict(output=len(shots),nearLine=int(bool(close)),inWindow=len(close))
    if kind not in ("on","off"):
        raise ValueError("not a shoot anchor")
    counts=Counter()
    for lim in WINDOWS:
        counts[str(lim)]=sum(abs(x["t"]-anchor)<=lim+1e-6 for x in shots)
    close=[x for x in shots if abs(x["t"]-anchor)<=2.000001]
    closest=min(close,key=lambda x:(abs(x["t"]-anchor),x["known"]),default=None)
    return dict(output=len(shots),counts=dict(counts),inWindow=len(close),
                occurred=None if not closest else round(closest["t"]-anchor,4),
                available=None if not closest else round(closest["known"]-anchor,4),
                inTime=int(closest is not None and closest["known"]-anchor<=2.000001),
                clockControl=round(15.5-anchor,4))


def label(doc):
    info=doc["meta"]
    anchor=(int(info["action_position"])-int(info["clip_start"]))/1000
    if not (0<=anchor<src.N/src.FPS):
        raise ValueError("out-of-range action")
    kind=TYPES.get(info["action_class"]) if info["visibility"]=="visible" else None
    return dict(kind=kind,anchor=anchor,action=info["action_class"],game=info["game_id"],
                shown=info["visibility"]=="visible")


def sample(game,run):
    anchor=label(game)
    stats=candidate(run["events"],anchor["anchor"],anchor["kind"])
    if anchor["kind"] is not None:
        stats["ball"]=ball_window(match.align(game,run),anchor["anchor"])
    return dict(**anchor,**stats)


def data(mode,rev):
    row=load(OUT/TAG/(mode+".json"))
    if row["version"]!=rev or row["mode"]!=mode:
        raise ValueError("different scorer")
    for k,x in row["clips"].items():
        if x["inputs"]!=[file_hash(ref.path(k)),file_hash(app.path(mode,k))]:
            raise ValueError("different input")
    if Counter(q["kind"]for q in row["clips"].values())!=Counter({"on":15,"off":17,"line":15,None:117}):
        raise ValueError("different benchmark subset")
    return row["clips"]


def assess(mode):
    rev=revision()
    refs=ref.version()
    run=app.version()
    rows={}
    for split in src.SPLITS:
        with src.open_split(split,verify=False) as (_,clips,_digest):
            for k in clips:
                game=ref.read(k,split,refs)
                observed=app.read(mode,k,split,run)
                rows[k]=dict(split=split,inputs=[file_hash(ref.path(k)),file_hash(app.path(mode,k))],
                             **sample(game,observed))
                if rows[k]["kind"]:
                    print(mode,k,rows[k]["kind"],rows[k]["anchor"],rows[k]["output"],rows[k]["inWindow"],flush=True)
    if rev!=revision():
        raise RuntimeError("changed score")
    save(OUT/TAG/(mode+".json"),dict(version=rev,mode=mode,clips=rows))
    data(mode,rev)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--mode",choices=app.MODES,action="append")
    opt=parser.parse_args()
    for mode in opt.mode or app.MODES:
        assess(mode)

