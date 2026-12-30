"""Exploratory, directional checks following a pitchMotion candidate."""
from __future__ import annotations

from collections import Counter
import math

from common import HERE, OUT, guard, save, file_hash
from diamond_poses import load_file, read, SOURCE

RESULT = OUT/"diamond-order"/"summary.json"
DIRECTIONS = ("main", "reverse")
LAGS = (0, 3, 6)
KINDS = ("cue", "pair", "full")


def feature(v):
    pts = v.reshape(17,3)
    inside = (pts[:,0] >= 0) & (pts[:,1] >= 0) & (pts[:,0] < 1280) & (pts[:,1] < 720)
    if not inside[[5,6,9,10,11,12,13,14,15,16]].all():
        return None
    y = pts[:,1]
    h = min(720, max(y[inside])+.06*(max(y[inside])-min(y[inside]))) - max(
        0,min(y[inside])-.06*(max(y[inside])-min(y[inside])))
    if h <= 0:
        return None
    reach = math.dist(pts[9,:2], pts[10,:2])/h
    torso = (y[11]+y[12]-y[5]-y[6])/(2*h)
    gap = abs(y[16]-y[15])/h
    lift = max(abs(y[13]-y[14])/h, gap)
    return reach, torso, gap, lift


def orders(samples):
    """Each index i is decided from samples[:i+1]. No elapsed time from the crop is used."""
    ready = []
    high = []
    clear = []
    state = []
    for i,s in enumerate(samples):
        if s is not None:
            reach, torso, gap, lift = s
            if reach > .34:
                for j, peak, strict in high:
                    if 1<=i-j<=14 and gap <= .8*peak:
                        clear.append((j, strict))
            if reach <= .23 and torso >= .18:
                if lift >= .125:
                    high.append((i,lift,any(1<=i-k<=8 for k in ready)))
                if gap<=.10:
                    ready.append(i)
        active=[strict for j,strict in clear if i-j<=18]
        state.append(2 if any(active) else 1 if active else 0)
    return state


def lag(first, start, states, level):
    if first is None:
        return None
    index, remainder = divmod(first[0]+20-start,6)
    if remainder or not 0<=index<len(states):
        raise ValueError("phase changed")
    for i in range(index, min(len(states),index+max(LAGS)+1)):
        if states[i] >= level:
            return i-index
    return None


def compare():
    meta, rows = read()
    tracks = load_file(0)
    counts = Counter()
    for key, item in zip(sorted(k for k,t in tracks.items() if t.unique), rows, strict=True):
        track = tracks[key]
        if (item["pitcher"], item["code"]) != key[:2] or item["clean"] != track.smooth:
            raise ValueError("track identity")
        states = [feature(r) for r in track.frames]
        for way in DIRECTIONS:
            source = next(x for x in item["out"] if x["mode"]==way and x["fps"]==10)
            snapshots = states if way=="main" else states[::-1]
            phases = [orders(snapshots[i::6]) for i in range(6)]
            for i, name in enumerate(KINDS):
                waits = [lag(v,j,phases[j],i) for j,v in enumerate(source["first"])]
                for budget in ([0] if i==0 else LAGS):
                    hit=[d for d in waits if d is not None and d<=budget]
                    fields=(item["clean"], way, name, budget)
                    counts[fields+("clips",)] += 1
                    counts[fields+("candidates",)] += sum(v is not None for v in source["first"])
                    counts[fields+("passed",)] += len(hit)
                    counts[fields+("delay",)] += sum(hit)*100
                    counts[fields+("some",)] += int(bool(hit))
                    counts[fields+("stable",)] += int(len(hit)==6)
    out=[]
    for clean in (True,False):
        for way in DIRECTIONS:
            for i,name in enumerate(KINDS):
                for budget in ([0] if i==0 else LAGS):
                    data = {m:counts[clean,way,name,budget,m] for m in
                            ("clips","candidates","passed","delay","some","stable")}
                    if (not 0 <= data["passed"] <= data["candidates"] <= 6*data["clips"] or
                       not 0 <= data["stable"] <= data["some"] <= data["clips"] or
                       (i==0 and data["passed"]!=data["candidates"])):
                        raise ValueError("direction counts")
                    out.append(dict(clean=clean, direction=way, kind=name, limit=budget*100,
                                    phases=data["clips"]*6, **data))
    if sum(r["clips"] for r in out if r["kind"]=="cue" and r["direction"]=="main")!=meta["inventory"][0]["unique"]:
        raise ValueError("order trials")
    return out


def version():
    return dict(first=file_hash(SOURCE), script=guard("diamond-order", [HERE/"DIAMOND_ORDER.md",
                                                     HERE/"diamond_order.py"]))


if __name__=="__main__":
    result=compare()
    save(RESULT,dict(source=version(), rows=result))
    for r in result:
        if r["clean"]:
            print(r["direction"], r["kind"], r["limit"], r["passed"], r["stable"],r["delay"])
