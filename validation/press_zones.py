"""Localise the matched observations without changing the original cells or targets."""
from __future__ import annotations

from collections import Counter
from pathlib import Path
import math

import numpy as np

from common import OUT,CACHE,HERE,load,save,guard
import press_pairs as m
import press_windows as w

TAG="press-zones"
SECTORS=tuple(str(x)+str(y)for x in range(6)for y in range(3))


def location(point):
    x,y=point[:2]
    a,b=x*(105/120),y*(68/80)
    edge=min(b,68-b)
    sector=sum(x>=start for start in (20,40,60,80,100))
    return str(sector)+str(int(edge>=10)+int(edge>=22)),a,b


def reference(key,rows):
    events=load(w.snap.BASE/"events"/(key+".json"))
    snap={q["event_uuid"]:q["freeze_frame"] for q in load(w.snap.BASE/"three-sixty"/(key+".json"))}
    count=Counter(eligible=len(rows))
    by_order={e["index"]:e for e in events}
    for e in events:
        if e["type"]["name"]!="Shot" or e["period"]>4:
            continue
        count["shots"]+=1
        count["startRight"]+=e["location"][0]>60
        end=e["shot"].get("end_location")
        if end:
            count["knownEnd"]+=1
            count["endRight"]+=end[0]>60
    for r in rows:
        e=by_order[r["order"]]
        z,x,y=location(e["location"])
        actor,=[p for p in snap[e["id"]]if p["actor"]]
        expected,a,b=location(actor["location"])
        w.need(expected==str(r["zone"])+str(r["width"]),(key,"incorrect location",a,b,r["zone"],r["width"]))
        count["outside"]+=int(not(0<=a<=105 and 0<=b<=68))
        count["changed"]+=expected!=z
        count["overTwo"]+=math.hypot(x-a,y-b)>2
    fields=("eligible","shots","startRight","knownEnd","endRight","changed","overTwo","outside")
    return {k:count[k] for k in fields}


def build(rows):
    sectors={k:[]for k in SECTORS}
    for q in rows:
        sectors[str(q["zone"])+str(q["width"])].append((q,q))
    return {z:{k:m.metric(q,k)for k in m.KINDS}for z,q in sectors.items()}


def verify(details,primary):
    for kind in m.KINDS:
        full=primary[kind]
        parts=[q[kind]for q in details.values()]
        for field in ("raw","kept","weight","cells","shared"):
            total=np.array([q[field]for q in parts]).sum(axis=0)
            w.need(np.allclose(total,full[field],atol=2e-7,rtol=0),"split count "+field)
        if full["weight"]>0:
            avg=sum(q["weight"]*np.array(q["adj"]) for q in parts if q["weight"]>0)/full["weight"]
            w.need(np.allclose(avg,full["adj"],atol=2e-7,rtol=0),"split rates")


def run():
    rev=guard(TAG,[Path(__file__),HERE/"PRESS_ZONES.md",HERE/"press_pairs.py",HERE/"press_windows.py"])
    source=load(OUT/m.TAG/"summary.json")
    sets={}
    checks=[]
    for i,g in enumerate(source["games"],1):
        key=g["key"]
        rows=load(CACHE/w.TAG/(key+".json"))["rows"]
        sets[key]=build(rows)
        checks.append(dict(key=key,**reference(key,rows)))
        if i%50==0:
            print(i,flush=True)
    result={}
    rng=np.random.default_rng(m.SEED)
    for group,info in source["groups"].items():
        members=sorted(q["key"]for q in source["games"]if group=="all"or q["group"]==group)
        n=len(members)
        draws=rng.multinomial(n,np.full(n,1/n),size=m.REPEATS).astype(np.float64)
        details={sector:{kind:m.summarize(np.array([sets[k][sector][kind]for k in members]),draws)
                         for kind in m.KINDS}for sector in SECTORS}
        verify(details,info["results"]["all"])
        result[group]=details
    totals={k:sum(q[k]for q in checks)for k in checks[0]if k!="key"}
    print(totals)
    save(OUT/TAG/"summary.json",dict(revision=rev,groups=result,checks=checks,counts=totals))


if __name__=="__main__":
    run()

