"""Illustrative post-score traces. The scene selection never changes any threshold or metric."""
from __future__ import annotations

import math
from functools import lru_cache
import numpy as np

from common import load
import attack_alerts as alarms
import attack_features as feat
import attack_models as model
import attack_pack as pack
import attack_score as score

KINDS=("hit","own","miss")
LEFT=60
RIGHT=30


def nominate(rows,task,rule):
    choices={k:[]for k in KINDS}
    for game in rows:
        key=game["key"]
        trials=game["policies"][rule]
        if trials["cut"]is None:
            continue
        ext={r["index"]:r for r in score.references(key,task)[0]}
        clock,period=alarms.stamps(key)
        bounds={n:(int(clock[period==n][0]),int(clock[period==n][-1]))for n in (1,2)}
        def add(kind,r,t):
            a,b=bounds[r["scene"]]
            if not a<=t-LEFT or not t+RIGHT<=b or t%2 or not r["start"]<=t<r["end"]:
                return
            choices[kind].append((key,t,r))
        for scene,stamp,side,_,category,num,_ in trials["events"]:
            if category not in ("hit","own"):
                continue
            r=ext[num]
            if r["scene"]!=scene or r["owner"]!=side:
                raise ValueError("side mismatch")
            add(category,r,stamp)
        for i,sampled,_,twice,lag,_ in trials["cases"]:
            if lag is not None or not sampled or not twice:
                continue
            r=ext[i]
            # The midpoint is defined only for retrospective missed examples.
            add("miss",r,2*((r["start"]+r["end"])//4))
    out={}
    for name,items in choices.items():
        if not items:
            raise ValueError("no representative case")
        if name=="hit":
            order=sorted(items,key=lambda row:(row[1]-row[2]["start"],row[0],row[1]))
        else:
            order=sorted(items,key=lambda row:(row[2]["end"]-row[2]["start"],row[0],row[1]))
        out[name]=order[len(items)//2]
    return out


@lru_cache(maxsize=2)
def source(key):
    meta=load(feat.BASE/(key+".json"))
    with np.load(feat.BASE/(key+".npz"),allow_pickle=False)as q:
        return meta,np.rint(q["t"]*10).astype(int),q["xy"],q["seen"],q["period"]


def collect_sample(task,rule,kind,candidate,fold):
    key,stamp,ref=candidate
    meta,tick,xy,seen,scene=source(key)
    half=ref["scene"]
    side=ref["owner"]
    clock,_=alarms.stamps(key)
    if set(fold["teams"])!=set(map(int,meta["sides"]))or key not in fold["test"]:
        raise ValueError("not out of sample")
    start=stamp-LEFT
    until=stamp+RIGHT
    pick=(tick>=start)&(tick<=until)
    if np.any(scene[pick]!=half)or not np.array_equal(tick[pick],np.arange(start,until+1)):
        raise ValueError("mixed timebase")
    samples=[[[i,round(float(x),2),round(float(y),2),int(d)]
              for i,((x,y),d)in enumerate(zip(frame,visible,strict=True))if math.isfinite(x+y)]
              for frame,visible in zip(xy[pick],seen[pick],strict=True)]
    players={i:{k:meta["players"][i-1][k]for k in ("side","number","keeper")}
                 for i in sorted({q[0]for f in samples for q in f if q[0]})}
    streams={}
    choose=(clock>=start)&(clock<=until)
    for arm in feat.ARMS:
        doc=load(score.target(key,arm,task))
        q=doc["policies"][rule]
        emitted={r[1]:r for r in q["events"]if r[0]==half and start<=r[1]<=until}
        with np.load(model.target(arm,task,fold),allow_pickle=False)as p:
            values=p["game"+key][:,choose]
        marks=[]
        for t,v in zip(clock[choose].tolist(),values.T.tolist(),strict=True):
            found=emitted.get(t)
            if found and found[3]!=v[feat.SIDES.index(found[2])]:
                raise ValueError("unknown vote")
            marks.append([*v,found[2]if found else None])
        if len(marks)*2-1!=len(samples):
            raise ValueError("mismatched clip stamps")
        if arm=="context":
            if kind!="miss"and (emitted[stamp][4]!=kind or emitted[stamp][2]!=side):
                raise ValueError("wrong focus")
            if kind=="miss"and any(e[2]==side and ref["start"]<=e[1]<ref["end"] for e in q["events"]):
                raise ValueError("not a miss")
        streams[arm]=dict(marks=marks,cut=q["cut"])
    intervals=[dict(a=max(start,r["start"])-start,b=min(until+1,r["end"])-start,phase=r["phase"],team=r["owner"])
               for r in score.references(key,task)[0] if r["scene"]==half and r["start"]<=until and r["end"]>start]
    return dict(key=key,title=meta["title"],period=half,start=start/10,index=LEFT,frames=samples,
           side=side,direction=meta["directions"][half-1]*(1 if side=="H"else -1),
           reason=kind,phase=ref["phase"],phaseStart=ref["start"]/10,phaseEnd=ref["end"]/10,
           spans=intervals,players=players,streams=streams)


def collect():
    registry={k:r for r in model.folds()for k in r["test"]}
    result={}
    for task in pack.TASKS:
        groups={}
        rows=pack.ordered("context",task)
        for policy in pack.RULES:
            selected=nominate(rows,task,policy)
            groups[policy]={kind:collect_sample(task,policy,kind,choice,registry[choice[0]])
                            for kind,choice in selected.items()}
        result[task]=groups
    source.cache_clear()
    return result

