"""Nest the observable conditions that would have to precede a matched pass."""
from __future__ import annotations

import math
from collections import defaultdict

from common import OUT,HERE,file_hash,guard,load,save
import clasico_replay as replay
from clasico_score import source,align,matches,category
from clasico_align import TAG as ALIGNED,remap,sync

TAG="clasico-losses"
ENDPOINTS=("from","to","both")
STEPS=("time","player","ball","within","nearest","contact","hit")


def samples(clean,item,name):
    hz,radius,offset=replay.METHODS[name]
    valid={round(10*t):uid for half,t,uid,known in item["contacts"]}
    if len(valid)!=len(item["contacts"]):
        raise ValueError("multiple confirmed holders")
    frames={}
    confirmed=owners=0
    for i in range(offset,len(clean),10//hz):
        p,_,ball=clean[i]
        owner=replay.identified(p,ball,radius,.25)
        contact=valid.get(i)
        if contact and contact!=owner:
            raise ValueError("impossible contact")
        owners+=owner is not None
        confirmed+=contact is not None
        frames[i]=({q[0]:q[7:] for q in p},ball,owner,contact)
    if len(frames)!=item["frames"] or owners!=item["owners"] or confirmed!=len(valid):
        raise ValueError("changed reading")
    return frames


def gate(data,t,uid,radius):
    left,right=math.ceil(t*10-6-1.e-5),math.floor(t*10+6+1.e-5)
    step=1
    for i in range(left,right+1):
        if i not in data:
            continue
        points,ball,owner,contact=data[i]
        if uid not in points:
            continue
        step=max(step,2)
        if ball is None:
            continue
        step=max(step,3)
        if math.dist(ball,points[uid])>radius:
            continue
        step=max(step,4)
        if owner!=uid:
            continue
        step=max(step,5)
        if contact==uid:
            return 6
    return step


def pair_gate(data,r,plan,radius):
    start=end=both=0
    for row in plan:
        stop=r["t"]+row["offset"]
        if not row["t"]-.900001<=stop<=row["t"]+sync.STEP+.600001:
            continue
        one=gate(data,r["from"]+row["offset"],r["track"],radius)
        two=gate(data,stop,r["other"],radius)
        start=max(start,one)
        end=max(end,two)
        both=max(both,min(one,two))
    return start,end,both


def audit(data,item,plan,refs,radius,check):
    events,_=remap(item["events"],plan)
    hits={j for i,j in align([p for p in events if p["type"]=="pass"],refs)}
    if len(hits)!=check:
        raise ValueError("stale pair count")
    rows=defaultdict(lambda:{k:[0]*(1+len(STEPS)) for k in ENDPOINTS})
    for i,r in enumerate(refs):
        levels=pair_gate(data,r,plan,radius)
        if i in hits and min(levels)!=6:
            raise ValueError(("unexplained matched pass",r["id"],levels))
        for k in ("all",*category(r)):
            for name,n in zip(ENDPOINTS,levels,strict=True):
                values=rows[k][name]
                for a in range(n+1):
                    values[a]+=1
                values[-1]+=i in hits
    return {k:{name:dict(zip(("ref",*STEPS),v,strict=True))for name,v in group.items()} for k,group in rows.items()}


def compare(key,match):
    base=load(OUT/ALIGNED/(key+".json"))
    path=OUT/sync.TAG/(key+".json")
    if file_hash(path)!=base["clock"]:
        raise ValueError("different clock")
    plans=load(path)
    logs=load(replay.FOLDER/(key+".json"))
    folder=replay.feed.HOME/"matches"/key
    if file_hash(folder/"structured_data.json")!=plans["tracking"]:
        raise ValueError("changed feed")
    detail=load(folder/"match_data.json")
    lookup=replay.feed.roster(key,detail)
    raw=load(folder/"structured_data.json")
    sig,passes,end=source(key,match)
    if sig["signature"]["events"]!=plans["events"]:
        raise ValueError("different event file")
    result=[]
    for j,row in enumerate(logs["halves"]):
        h=j+1
        clean,_,_,_,qa=replay.feed.parse_half([f for f in raw if f["period"]==h],h,detail,lookup)
        refs=[p for p in passes if p["scene"]==h and p["outcome"] is None]
        methods={}
        for name,item in row["methods"].items():
            frames=samples(clean,item,name)
            records=base["halves"][j]["methods"][name]
            radius=replay.METHODS[name][1]
            methods[name]={cfg:audit(frames,item,plan,refs,radius,records[cfg]["counts"]["hit"])
                           for cfg,plan in plans["halves"][j]["plans"].items()}
        result.append(dict(half=h,methods=methods))
    return dict(game=key,baseline=file_hash(OUT/ALIGNED/(key+".json")),halves=result)


def main():
    code=guard(TAG,[HERE/k for k in ("clasico_losses.py","CLASICO_LOSSES.md","clasico_align.py","clasico_score.py",
                                    "clasico_replay.py","clasico_clock.py","euro_replay.py","matchers.py")])
    for key,match in matches().items():
        result=compare(key,match)
        save(OUT/TAG/(key+".json"),dict(code=code,**result))
        print(key,result["halves"][0]["methods"]["five"]["previous"]["all"]["both"],flush=True)


if __name__=="__main__":
    main()

