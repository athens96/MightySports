"""Explain replayed screen decisions by comparing the recorded engine state to provider timelines."""
from __future__ import annotations
from collections import Counter,defaultdict
import argparse
import numpy as np

from acb import PRED
from acb_source import TRACK,events,fixtures
from acb_trace import read
from common import HERE,OUT,load,save,file_hash,guard
from score_acb import TAG

REVIEW="acb-screens"
STEPS=("control","closeGuard","partner","block","stationary","armed","confirmed","match")


def assignments(rows):
    by=defaultdict(list)
    for q in rows:
        by[q["period"],str(q["offPlayerId"])].append((q["startFrame"],q["endFrame"],str(q["defPlayerId"])))
    def at(period,i,a):
        who={d for start,end,d in by[period,a]if start<=i<end}
        return next(iter(who))if len(who)==1 else None
    return at


def status(at,r,i):
    a,b=[at(r["scene"],i,r[k])for k in ("id","to")]
    old,new=r["onGuard"],r["bigGuard"]
    if not a or not b or a==b:
        return "unknown"
    if (a,b)==(old,new):
        return "same"
    if (a,b)==(new,old):
        return "swapped"
    return "other"


def starts(calls):
    # Candidate level is always cumulative within one frame.
    seen={}
    for tick,player,guard,*pairs in calls:
        assert tick not in seen
        seen[tick]=(str(player),2 if guard else 1,dict(zip(pairs[0::2],pairs[1::2],strict=True)))
    return seen


def explain(r,matched,attempts,frames,at,bounds):
    t=r["t"]
    L,R=max(bounds[0],t-51),min(bounds[1],t+15)
    stage=0
    for i in range(L,R+1):
        if i in frames:
            actor,base,levels=frames[i]
            if actor==r["id"]:
                stage=max(stage,levels.get(int(r["to"]),base))
    pool=[z for z in attempts[r["scene"],r["id"],r["to"]]if L<=z["t"]<=R]
    out=dict(ref=r["ref"],stage=stage,attempts=len(pool),marked=matched is not None)
    if not pool:
        assert matched is None
        return out
    assert stage==5
    fired=[z for z in pool if z.get("fired")is not None]
    eligible=fired or pool
    if matched:
        eligible=[x for x in fired if x["t"]==matched["t"]]
        assert len(eligible)==1
    q=min(eligible,key=lambda v:(abs(v["t"]-t),v["t"]))
    out.update(stage=8 if matched else 7 if fired else 6,
               end=q["end"],start=q["t"],guard=q["guard"],last=q["last"])
    if matched:
        assert matched["known"]==q["fired"]and matched["switchAt"]==q.get("changed")
        assert q["t"]-15<=t<=q["fired"]+15
        out.update(fired=q["fired"],switch=q.get("changed"),oldRight=q["guard"]==r["onGuard"])
        if "changed"in q:
            out.update(replacement=q["replacement"],newRight=q["replacement"]==r["bigGuard"],
                       at=status(at,r,q["changed"]),after=status(at,r,q["changed"]+13))
    elif fired:
        out["end"]="outside" if all(t>x["fired"]+15 for x in fired)else"duplicate"
    return out


def review(k):
    d=read(k)
    assert file_hash(PRED/"full25"/f"{k}.json")==d["digest"]
    m=load(OUT/TAG/f"{k}.json")
    by=defaultdict(list)
    for z in d["tries"]:
        by[z["period"],z["id"],z["to"]].append(z)
    refs=m["refs"]["screen"]
    pairs={j["ref"]:j for j in m["cells"]["full25"]["linked"]["screen"]}
    with np.load(TRACK/f"{k}.npz")as z:
        t=z["t"]
    periods={j:(int(g[0,0]),int(g[-1,0])) for j in set(t[:,1])if len(g:=t[t[:,1]==j])}
    call=starts(d["calls"])
    at=assignments(events(k)["matchups"])
    why=[explain(r,pairs.get(r["ref"]),by,call,at,periods[r["scene"]])for r in refs]
    assert sum(q["marked"]for q in why)==len(pairs)
    return dict(game=k,trace=d["digest"],ticks=len(call),events=d["eventCount"],
                trials=len(d["tries"]),rows=why)


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--limit",type=int)
    n=cli.parse_args().limit
    guard("acb-review",[HERE/"screen_review.py",HERE/"SCREEN_TRACE.md"])
    for k in list(fixtures())[:n]:
        q=review(k)
        save(OUT/REVIEW/f"{k}.json",q)
        print(k,len(q["rows"]),Counter(z["stage"]for z in q["rows"]),flush=True)


if __name__=="__main__":
    main()
