"""Reference-side spatial cues at annotated pass endpoints. Never read app events here."""
from __future__ import annotations

from collections import Counter
import math
import time

import numpy as np

from common import HERE,OUT,CACHE,guard,load,save,file_hash
from feeds import BASE,SKILL
from camera_inventory import require
from delivery_board import population,roster
import offball_source as activity
import endpoint_labels as labels
import score_combinations as paired

TAG="delivery-reference"
SUMMARY=OUT/TAG/"source.json"
STYLES=("keeper","direct","switch","wing","escape")
POINTS=("actor","ball","event")


def version():
    return guard(TAG,[HERE/n for n in ("DELIVERY_SCORE.md","delivery_truth.py","delivery_board.py","endpoint_labels.py",
        "offball_source.py","reference.py","score_combinations.py","feeds.py","metrica12.py",
        "dfl_retime.py","camera_inventory.py","common.py")])


def path(key):return CACHE/TAG/(key+".json")


def signature(key,revision):
    files=[BASE/(key+".json"),BASE/(key+".npz")]
    if population(key)=="skill":
        files.extend([SKILL/(key+"_dynamic_events.csv"),SKILL/(key+"_match.json")])
        if key=="1953632":files.append(SKILL/"2006229_match.json")
    else:files+=labels.inputs(key)
    return dict(key=key,revision=revision,digests=[file_hash(p)for p in files])


def classification(a,b,sign,elapsed,keeper,before,after,extra):
    if not (activity.inside(a)and activity.inside(b)):
        return {k:None for k in STYLES}
    def flank(y):return -1 if y<68/3 else 1 if y>136/3 else 0
    length=math.dist(a,b)
    x=a[0]if sign==1 else 105-a[0]
    z=b[0]if sign==1 else 105-b[0]
    direction=flank(a[1])*flank(b[1])
    delta=abs(a[1]-b[1])
    quick=elapsed<=3+1.e-6
    return dict(
       keeper=bool(keeper and x<35 and z<=52.5 and length<=25),
       direct=bool(length>=25 and z-x>=20 and (quick or z>52.5)),
       switch=None if not quick and after is None else bool(direction==-1 and delta>=28 and (quick or after>=4)),
       wing=None if extra is None else bool(direction==1 and extra and (5<=length<=20 or min(b[1],68-b[1])<=12)),
       escape=None if before is None or after is None or extra is None else
           bool(before<=2.5 and after-before>=2 and (after>=4 or extra)))


def point(a):
    return [float(x)for x in a]if a is not None and np.isfinite(a).all()else None


def annotate(meta,case,xy,seen,i,j):
    sender,receiver=case["track"],case["other"]
    keeper=meta["players"][sender-1]["keeper"]
    sign=activity.attack(meta,case)
    side=case["side"]
    elapsed=case["t"]-case["from"]
    require(sign in (-1,1)and elapsed>=-1.e-6 and all(meta["players"][k-1]["side"]==side for k in (sender,receiver)),
          "reference roles and direction")
    actors=point(xy[i,sender]),point(xy[j,receiver])
    ball=point(xy[i,0]),point(xy[j,0])
    def distance_candidates(target,t,rival=True):
        if not activity.inside(target):return None
        candidates=[]
        for actor,person in enumerate(meta["players"],1):
            if (person["side"]!=side)!=rival or actor in (sender,receiver):continue
            item=xy[t,actor]
            if activity.inside(item):candidates.append(math.dist(item,target))
        return min(candidates,default=None)
    before=distance_candidates(actors[0],i)
    after=distance_candidates(actors[1],j)
    ally=distance_candidates(actors[1],j,False)
    nearby=ally<=16 if ally is not None else None
    changes={"actor":actors,"ball":ball}
    if population(meta["key"])!="elastic":
        changes["event"]=tuple(activity.normalize(case[tag],meta["pitch"],sign)
              if population(meta["key"])=="skill"else case[tag]for tag in ("a","b"))
    checks={k:classification(*ab,sign,elapsed,keeper,before,after,nearby)for k,ab in changes.items()}
    valid={k:bool(activity.inside(a)and activity.inside(b))for k,(a,b)in changes.items()}
    absent={k:bool(a is None or b is None)for k,(a,b)in changes.items()}
    detection=None if seen is None else bool(seen[i,sender]and seen[j,receiver])
    bothball=None if seen is None else bool(seen[i,0]and seen[j,0])
    return dict(**{k:case[k]for k in ("scene","id","side","track","other","from","t")},sign=sign,
        seen=detection,keeper=keeper,ballSeen=bothball,coords=valid,missing=absent,
        checks=checks,level=elapsed<=1.e-6)


def prepare(meta):
    key=meta["key"]
    g=population(key)
    if g=="skill":
        refs,listed=paired.skill(meta)
    else:
        refs,_=labels.fetch(meta)
        listed=len(refs)
    with np.load(BASE/(key+".npz"),allow_pickle=False)as z:
        t=z["t"]
        xy=z["xy"].astype(float)
        phase=z["period"]
        masking=z["seen"]if g=="skill"else None
    loc={(int(half),round(tick*10000)):n for n,(half,tick)in enumerate(zip(phase,t,strict=True))}
    require(len(loc)==len(t),"unique reference sample ticks")
    def locate(e,name):
        index=loc.get((int(e["scene"]),round(e[name]*10000)))
        require(index is not None and abs(t[index]-e[name])<1e-6,"exact provider tick")
        return index
    truth=[annotate(meta,e,xy,masking,locate(e,"from"),locate(e,"t"))for e in refs]
    require(len(truth)==len({v["id"]for v in truth})<=listed,"unique two-ended pass")
    return dict(listed=listed,source=g,rows=truth)


def read(key,revision):
    q=load(path(key))
    require(q["stamp"]==signature(key,revision),"same endpoints")
    return q["truth"]


def main():
    start=time.monotonic()
    results={}
    revision=version()
    for key in roster():
        dest=path(key)
        if not dest.exists():
            stamp=signature(key,revision)
            data=prepare(load(BASE/(key+".json")))
            require(stamp==signature(key,revision),"same labels")
            save(dest,dict(stamp=stamp,truth=data))
        truth=read(key,revision)
        results[key]=file_hash(dest)
        print(key,len(truth["rows"]),round(time.monotonic()-start,2),flush=True)
    require(len(results)==26 and revision==version(),"all labels")
    save(SUMMARY,dict(revision=revision,checks=results))


if __name__=="__main__":main()

