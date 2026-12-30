"""All-attempt validation for rim trajectories. Matching is independent of shooter and result."""
from __future__ import annotations

from collections import Counter,defaultdict
import math
import time

from common import OUT,HERE,load,save,file_hash,guard,rates
from assist_tracks import require
import assist_refs as refs
import arc_data as data
import arc_pairs as pairs
import arc_model as model
import arc_tune as tune

TAG="arc-score"
RULES={"main":(1500,2000),"narrow":(1500,1000),"zero":(0,2000),"shift":(16500,2000)}
GROUPS=("dunk","close","hook","jump","three","other")


def version():
    return guard(TAG,[HERE/f for f in ("arc_score.py","arc_pairs.py","arc_tune.py",
                      "ARC_PROTOCOL.md","ARC_SETTINGS.md")])


def target(key):
    data.path(key)
    return OUT/TAG/(key+".json")


def category(g):
    if g["size"]==3:return "three"
    action=(g.get("action")or"").lower()
    if "dunk"in action:return "dunk"
    if "layup"in action or"tip"in action:return "close"
    if "hook"in action:return "hook"
    if "jump"in action or"fadeaway"in action:return "jump"
    return "other"


def subtype(goals,by_ref):
    out=defaultdict(Counter)
    for j,g in enumerate(goals):
        row=out[category(g)]
        row["ref"]+=1
        row["made"]+=g["success"]
        if j not in by_ref:continue
        a=by_ref[j]
        row["linked"]+=1
        row["actor"]+=int(a["handler"]==g["actor"])
        row["withActor"]+=int(bool(a["handler"]))
        row["positive"]+=int(a["positive"] and g["success"])
        row["sameResult"]+=int(a["positive"]==g["success"])
        row["allThree"]+=int(a["positive"]==g["success"] and a["handler"]==g["actor"])
    return dict(out)


def coincide(a,ft):
    return any(a["quarter"]==q["quarter"] and abs(a["clock"]-q["clock"])<=500 for q in ft)


def location(a,g,reverse=False):
    if a["position"]is None or not g["chart"]:return None
    sx=-1 if reverse else 1
    return round(math.dist(a["position"],[sx*g["x"]/10,g["y"]/10]),5)


def evaluate(calls,goals,ft,rule):
    mapping=pairs.align(calls,goals,*RULES[rule])
    count=Counter()
    times=[]
    places=[]
    correct=[]
    flipped=[]
    placed=[]
    by_ref={}
    paired=set()
    for p in mapping:
        a,g=calls[p.call],goals[p.ref]
        by_ref[p.ref]=a
        paired.add(p.call)
        actor=bool(a["handler"])
        same=a["handler"]==g["actor"]
        good=a["positive"]==g["success"]
        hit=bool(a["positive"] and g["success"])
        count["hasActor"]+=int(actor)
        count["actor"]+=int(same)
        count["team"]+=int(a["team"]==g["side"])
        count["hoop"]+=int(a["attack"]==g["side"])
        count["shotResult"]+=int(good)
        count["exact"]+=int(good and same)
        count["made"]+=int(hit)
        count["madeActor"]+=int(hit and same)
        count["missMade"]+=int(a["positive"]and not g["success"])
        count["missResult"]+=int(not a["positive"]and g["success"])
        count["ambiguous"]+=int(p.ambiguous)
        count["cleanActor"]+=int(same and not p.ambiguous)
        count["cleanMeasured"]+=int(actor and not p.ambiguous)
        count["rawWithin"]+=int(abs(p.raw)<=1000)
        if rule=="main":
            times.append(p.raw)
            place=location(a,g)
            if place is not None:
                places.append(place)
                if same:
                    correct.append(place)
                    flipped.append(location(a,g,True))
                count["within6"]+=int(place<=6)
                count["within3"]+=int(place<=3)
            placed.append([p.call,p.ref,p.raw,p.ambiguous])
    shots=rates(len(mapping),len(calls),len(goals))
    scored=rates(count["made"],sum(a["positive"]for a in calls),sum(g["success"]for g in goals))
    count["missingHandler"]=sum(a["handler"]==0 for a in calls)
    count["noChart"]=sum(not g["chart"]for g in goals)
    count["unassigned"]=len(calls)-len(paired)
    count["nearFree"]=sum(i not in paired and coincide(a,ft)for i,a in enumerate(calls))
    count["nearFreeMade"]=sum(i not in paired and a["positive"] and coincide(a,ft)for i,a in enumerate(calls))
    count["unpairedMade"]=sum(i not in paired and a["positive"]for i,a in enumerate(calls))
    require(shots["fp"]==count["unassigned"]and scored["fp"]==count["missMade"]+count["unpairedMade"]
            and len(by_ref)==shots["tp"] and count["nearFree"]<=shots["fp"],"arc accounting")
    row=dict(shots=shots,scored=scored,stats=count)
    if rule=="main":
        row.update(timing=times,place=places,correct=correct,reverse=flipped,
                   groups=subtype(goals,by_ref),assignment=placed)
    return row


def settings():
    chosen=tune.read()
    engine=model.version()
    trees=model.read(engine)
    keys=data.groups()
    require(set(chosen["games"]).isdisjoint(trees["games"])and
            set(chosen["games"]+trees["games"])=={k for k,s in keys.items()if s!="check"},"development keys")
    return chosen["chosen"],engine,file_hash(model.LEARN),refs.version()


def calls_for(key,config):
    choice,engine,digest,label=config
    raw,votes=model.predictions(key,engine,digest)
    require(raw["group"]=="check","non-test approach set")
    # Keep labels completely outside filter and classifier.
    tables={m:tune.filtered(raw["rows"],votes,m,choice[m])for m in model.METHODS}
    return {m:dict(calls=v)for m,v in tables.items()},raw,refs.read(key,label)


def stamps(key,code):
    return dict(code=code,label=file_hash(refs.target(key)),selection=file_hash(tune.RESULT),
                features=file_hash(data.record(key)),predictions=file_hash(model.target(key)))


def run():
    version_id=version()
    config=settings()
    start=time.monotonic()
    keys=[k for k,g in data.groups().items()if g=="check"]
    require(len(keys)==431,"check sample")
    for i,key in enumerate(keys,1):
        stamp=stamps(key,version_id)
        dest=target(key)
        if dest.exists():
            require(load(dest)["source"]==stamp,"stale alignment")
            continue
        tables,raw,labs=calls_for(key,config)
        goals,ft=labs["goals"],labs["frees"]
        results={}
        for m,row in tables.items():
            calls=row["calls"]
            results[m]={k:evaluate(calls,goals,ft,k)for k in RULES}
        save(dest,dict(key=key,n=len(raw["rows"]),counts=labs["counts"],source=stamp,results=results))
        if i%75==0 or i<=3:
            print("score",i,key,round(time.monotonic()-start,2),flush=True)
    print("done",len(keys),flush=True)


if __name__=="__main__":
    run()

