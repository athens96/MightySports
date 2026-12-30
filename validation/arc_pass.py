"""Look back from *predicted* basket approaches in the existing CourtHistory stream."""
from __future__ import annotations

from collections import Counter
import time

from common import OUT,HERE,guard,file_hash,load,save,rates
from assist_tracks import require
import assist_tracks as tracks
import assist_play as play
from assist_clock import LastBall
import arc_data as data
import arc_pairs
import arc_score

TAG="arc-chain"


def version():
    return guard(TAG,[HERE/f for f in ("arc_pass.py","ARC_SETTINGS.md","ARC_PROTOCOL.md",
                      "assist_clock.py","arc_score.py","arc_pairs.py")])


def target(key,hz):
    play.target(key,hz)
    return OUT/TAG/str(hz)/(key+".json")


def step(call,passage,ref):
    if not passage:
        return "none",False
    strict=passage["to"]==call["handler"] and call["team"]==passage["side"]==call["attack"]
    if ref is None:return "unmatched",strict
    if not ref["success"]:return "miss",strict
    if not ref["helper"]:return "solo",strict
    if ref["actor"]!=passage["to"]:return "receiver",strict
    if ref["helper"]!=passage["from"] or passage["side"]!=ref["side"]:return "sender",strict
    return "hit",strict


def chain(calls,goals,assignment,actions):
    # Predictor receives only chronological approach times, not result labels.
    latest=LastBall(actions)
    stream=[]
    for call in calls:
        passage,reason=latest.most_recent(call)
        stream.append((passage,reason))
    mapping=arc_pairs.align(calls,goals)
    require(assignment==[[m.call,m.ref,m.raw,m.ambiguous]for m in mapping],"different time mapping")
    paired={m.call:m.ref for m in mapping}
    gold=[g for g in goals if g["success"]and g["helper"]]
    alone=[g for g in goals if g["success"]and not g["helper"]]
    core=Counter(named=len(gold),solo=len(alone))
    groups=Counter()
    tight=Counter()
    lag=[]
    spread=[]
    by_ref={}
    for i,(call,(passage,reason))in enumerate(zip(calls,stream,strict=True)):
        reference=goals[paired[i]] if i in paired else None
        kind,strict=step(call,passage,reference)
        if passage:
            require(passage["known"]<=call["time"] and passage["scene"]==call["scene"],"future pass")
        if reference and reference["success"]:
            name="named"if reference["helper"]else"solo"
            core[name+"Seen"]+=1
            core[name+"Positive"]+=int(call["positive"])
            core[name+"Linked"]+=int(bool(passage))
            core[name+"Right"]+=int(kind=="hit")
            core[name+"Target"]+=int(bool(passage and passage["to"]==reference["actor"]))
            core[name+"_"+reason]+=1
            by_ref[reference["id"]]=int(kind=="hit")
            if kind=="hit":
                lag.append(call["time"]-passage["arrival"])
                if call["release"]is not None:
                    spread.append(call["time"]-call["release"])
        if call["positive"]and passage:
            groups[kind]+=1
            if strict:tight[kind]+=1
    require(groups["hit"]<=core["namedRight"]<=core["namedLinked"]<=core["namedSeen"]<=len(gold)
            and core["soloLinked"]<=core["soloSeen"]<=len(alone) and all(tight[k]<=groups[k]for k in tight),
            "assist chain totals")
    def row(c):
        return dict(reasons=c,rates=rates(c["hit"],sum(c.values()),len(gold)))
    return dict(core=core,anyPass=row(groups),verified=row(tight),lag=lag,spread=spread,
                matched=[k for k,ok in by_ref.items()if ok])


def run():
    code=version()
    check=arc_score.version()
    config=arc_score.settings()
    engine=play.version()
    vt=tracks.version()
    keys=[key for key,group in data.groups().items()if group=="check"]
    start=time.monotonic()
    for i,key in enumerate(keys,1):
        shot=load(arc_score.target(key))
        require(shot["source"]==arc_score.stamps(key,check),"arc inputs changed")
        meta=tracks.read(key,vt,False)
        tables,raw,labels=arc_score.calls_for(key,config)
        require(meta["payload"]==raw["source"]and labels["teams"]==meta["teams"],"same tracking and labels")
        for hz in play.RATES:
            source=dict(code=code,arcs=file_hash(arc_score.target(key)),history=file_hash(play.target(key,hz)))
            dest=target(key,hz)
            if dest.exists():
                require(load(dest)["source"]==source,"stale chain")
                continue
            history=play.read(key,hz,meta["payload"],engine)
            rows={}
            for m,method in tables.items():
                assignment=shot["results"][m]["main"]["assignment"]
                rows[m]=chain(method["calls"],labels["goals"],assignment,history["rows"])
            save(dest,dict(key=key,hz=hz,source=source,results=rows))
        if i%100==0 or i<=3:
            print("chain",i,key,round(time.monotonic()-start,2),flush=True)
    print("done",len(keys),flush=True)


if __name__=="__main__":
    run()

