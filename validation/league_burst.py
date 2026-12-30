"""Frame-window replay using only the 5 Hz prefix, with separate prediction instances."""
from __future__ import annotations

import subprocess
import time

from common import BASEBALL, HERE, OUT, guard, file_hash, load, save
import league_film as film

TAG="league-burst"
STYLES=("short","long","trio")


def trigger(record):
    return any(e["kind"]=="pitch" and e["used"] for e in record[-1])


def window(records, style, n):
    if style not in STYLES or n<1:
        raise ValueError("unexpected stream")
    open_at=None
    cause=None
    end=None
    last=40*(n-1)
    seen=-1
    for frame in records:
        t=frame[0]
        if not seen<t<=last or t%40:
            raise ValueError("5Hz clock")
        seen=t
        if end is not None and t>end:
            break
        measured=bool(frame[2] and frame[3])
        signaled=trigger(frame)
        if style!="trio":
            if not signaled:
                continue
            earlier,later=(640,1000) if style=="short" else (1400,1240)
            return dict(at=t,origin="cue",start=max(0,t-earlier),end=min(last,t+later))
        if open_at is None:
            if not (measured or signaled):
                continue
            open_at=t
            cause="trio" if measured else "cue"
        if signaled:
            end=min(t+1000,open_at+3600)
            break
        if measured:
            end=min(t+600,open_at+3600)
    if open_at is None:
        return None
    return dict(at=open_at,origin=cause,start=max(0,open_at-400),end=min(last,end))


def settings(original):
    return [dict(style=s,startPhase=t["start"],window=window(t["records"],s,original["frames"]))
           for s in STYLES for t in original["trials"] if t["mode"]=="sparse"]


def key(span):
    return str(span["start"])+"-"+str(span["end"])


def signature():
    return dict(profile=guard(TAG,[HERE/"league_burst.py",HERE/"BIG_LEAGUE_BURST.md"]),
                mode=film.source_version())


def base_tag(name,ver):
    return dict(source=ver,raw=file_hash(OUT/film.TAG/(name+".json")))


def clip(name,ver,base):
    doc=load(OUT/TAG/(name+".json"))
    if doc["stamp"]!=base_tag(name,ver) or doc["points"]!=settings(base):
        raise ValueError("dense replay changed")
    if len(doc["points"])!=5*len(STYLES):
        raise ValueError("missing sparse phase")
    peaks={key(p["window"]) for p in doc["points"] if p["window"]}
    if peaks!=set(doc["history"]):
        raise ValueError("missing window")
    for p in doc["points"]:
        w=p["window"]
        if w:
            if not 0<=w["start"]<=w["at"]<=w["end"]<base["frames"]*40:
                raise ValueError("bad gate")
            film.valid(doc["history"][key(w)],film.CONFIG[0],1+(w["end"]-w["start"])//40)
    return doc


def main():
    ver=signature()
    t0=time.monotonic()
    files=film.paths()
    with subprocess.Popen(["node",HERE/"league_film.mjs",BASEBALL],
                          stdout=subprocess.PIPE,stdin=subprocess.PIPE) as proc:
        try:
            for name in film.CLIPS:
                dst=OUT/TAG/(name+".json")
                raw=film.read(name,ver["mode"],files[name])
                if not dst.exists():
                    history={}
                    points=settings(raw)
                    frames=film.pixels(files[name])
                    for q in points:
                        span=q["window"]
                        if not span or key(span) in history:
                            continue
                        segment=frames[span["start"]//40:span["end"]//40+1]
                        if len(segment)==raw["frames"]:
                            history[key(span)]=raw["trials"][0]
                        else:
                            history[key(span)]=film.replay(proc,segment,film.CONFIG[0])
                    del frames
                    save(dst,dict(stamp=base_tag(name,ver),points=points,history=history))
                doc=clip(name,ver,raw)
                print(name,len(doc["history"]),sum(r["n"] for r in doc["history"].values()),
                      round(time.monotonic()-t0,1),flush=True)
            proc.stdin.write(bytes(16))
        finally:
            proc.stdin.close()
        if proc.wait()!=0 or proc.stdout.read().strip():
            raise ValueError("worker state")


if __name__=="__main__":
    main()
