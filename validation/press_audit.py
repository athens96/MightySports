"""Independent time lookup, duplicate references and non-overlapping outcome windows."""
from __future__ import annotations

from collections import Counter,defaultdict
from datetime import time
from pathlib import Path
from bisect import bisect_left,bisect_right
import numpy as np

from common import OUT,CACHE,HERE,load,save,guard
import press_windows as w
import press_pairs as m

TAG="press-audit"
VARIANTS=("spaced5","spaced10","isolated","recent")


def ms(e):
    value=time.fromisoformat(e["timestamp"])
    return (value.hour*3600+value.minute*60+value.second)*1000+value.microsecond//1000


def alternatives(anchors):
    sets={k:[] for k in VARIANTS}
    last={}
    previous=defaultdict(list)
    for q in anchors:
        period,side,t=q["period"],q["owner"],q["time"]
        for length in (5,10):
            if t-last.get((period,length),-20_000)>1000*length:
                sets["spaced"+str(length)].append(q)
                last[period,length]=t
        earlier=previous[period,side]
        i=bisect_left(earlier,t)
        sets["recent" if i and t-earlier[i-1]<=5000 else "isolated"].append(q)
        earlier.append(t)
    return sets


def first_refs(interval,actor,chain):
    found={}
    for dt,evt in interval:
        k=evt["type"]["name"]
        team=evt["team"]["id"]
        if k=="Shot":
            if team!=actor:
                found.setdefault("against",(dt,evt))
            else:
                found.setdefault("for",(dt,evt))
                if evt["possession"]==chain:
                    found.setdefault("same",(dt,evt))
        if dt>5000 or actor==evt["possession_team"]["id"]:
            continue
        found.setdefault("take",(dt,evt))
        if (k in ("Shot","Carry","Pass") and team==evt["possession_team"]["id"] and
                evt["play_pattern"]["name"] in ("From Counter","Regular Play")):
            found.setdefault("active",(dt,evt))
    return found


def verify_times(anchors,events):
    by_period=defaultdict(list)
    reference=defaultdict(Counter)
    sequences=defaultdict(set)
    input_by_order={}
    inversions=Counter()
    for e in events:
        p=e["period"]
        if p>4:
            continue
        time=ms(e)
        order=e["index"]
        history=by_period[p]
        input_by_order[order]=e
        if history and time<history[-1][0]:
            inversions[p]+=1
        history.append((time,order,e))
    clocks={}
    for p,lst in by_period.items():
        lst.sort()
        clocks[p]=[t for t,_,_ in lst]
    audit=Counter(reversedTimes=sum(inversions.values()),eligible=len(anchors))
    for q in anchors:
        a=input_by_order[q["order"]]
        p=q["period"]
        t=ms(a)
        team=q["owner"]
        w.need(a["type"]["name"]=="Pass" and t==q["time"] and a["period"]==p and team==a["team"]["id"]
               and team==a["possession_team"]["id"] and a["possession"]==q["possession"]
               and q["failed"]==int("outcome"in a["pass"]),"wrong pass anchor")
        start=bisect_left(clocks[p],t)
        stop=bisect_right(clocks[p],t+10_000)
        pool=[(at-t,item)for at,_,item in by_period[p][start:stop]]
        primary=[(dt,e)for dt,e in pool if dt>0 and e["index"]>q["order"]]
        base=first_refs(primary,team,q["possession"])
        for name in w.OBSERVATIONS:
            if name not in base:
                w.need(q[name]==0,"event not recorded")
                continue
            delay,e=base[name]
            w.need(q[name]==delay,"time to outcome")
            if name=="same":
                w.need(e["shot"]["statsbomb_xg"]==q["quality"],"shot value")
            reference[name][e["index"]]+=1
            sequences[name].add((p,e["possession"]))
        for kind,compare in (("timestamp",[(dt,e)for dt,e in pool if dt>0]),
                             ("includeTies",[(dt,e)for dt,e in pool if e["index"]>q["order"]])):
            if len(compare)==len(primary):
                continue
            audit[kind+"Pool"]+=1
            changed=first_refs(compare,team,q["possession"])
            for name in w.OBSERVATIONS:
                if (name in base)!=(name in changed):
                    audit[kind+"Flag"+name]+=1
                if name in changed and (name not in base or base[name][1]["index"]!=changed[name][1]["index"]):
                    audit[kind+"Index"+name]+=1
    for name in w.OBSERVATIONS:
        counts=reference[name]
        audit[name+"Opportunities"]=sum(counts.values())
        audit[name+"Events"]=len(counts)
        audit[name+"Repeated"]=sum(n>1 for n in counts.values())
        audit[name+"Sequences"]=len(sequences[name])
    return audit


def run():
    revision=guard(TAG,[Path(__file__),HERE/"press_pairs.py",HERE/"press_windows.py",HERE/"PRESS_ANCHORS.md"])
    base=load(OUT/m.TAG/"summary.json")
    arrays={k:[]for k in VARIANTS}
    tests=[]
    for i,g in enumerate(base["games"],1):
        key=g["key"]
        rows=load(CACHE/w.TAG/(key+".json"))["rows"]
        events=load(w.snap.BASE/"events"/(key+".json"))
        score=verify_times(rows,events)
        w.need(score["reversedTimes"]==g["input"]["reversedTimes"],"clock disagreement")
        for offset,kind in enumerate(w.OBSERVATIONS,1):
            w.need(score[kind+"Opportunities"]==sum(r[offset]for r in g["raw"]["press"]["raw"]),"outcome count")
        tests.append((key,score))
        alt=alternatives(rows)
        for name,selected in alt.items():
            arrays[name].append({k:m.metric([(q,q)for q in selected],k)for k in m.KINDS})
        w.need(len(alt["recent"])+len(alt["isolated"])==len(rows),"missing selection")
        if i%50==0:
            print(i,flush=True)
    fields=["reversedTimes","eligible","timestampPool","includeTiesPool"]
    for tag in w.OBSERVATIONS:
        fields+= [tag+x for x in ("Opportunities","Events","Repeated","Sequences")]
        fields+= [flag+which+tag for flag in ("timestamp","includeTies")for which in ("Flag","Index")]
    n=len(tests)
    stats={k:sum(counter[k]for _,counter in tests)for k in fields}
    records=[dict(key=key,**{k:r[k]for k in fields})for key,r in tests]
    rng=np.random.default_rng(m.SEED)
    draws=rng.multinomial(n,np.full(n,1/n),size=m.REPEATS).astype(np.float64)
    details={}
    for name,vectors in arrays.items():
        details[name]={k:m.summarize(np.array([item[k]for item in vectors]),draws)for k in m.KINDS}
    print(stats,flush=True)
    save(OUT/TAG/"summary.json",dict(revision=revision,rows=records,counts=stats,groups=details,
          reversedGames=sum(r["reversedTimes"]>0 for r in records)))


if __name__=="__main__":
    run()

