"""Pair the actual desk decisions at a pass with subsequent events, never mixing periods."""
from __future__ import annotations

from bisect import bisect_right
from collections import Counter,defaultdict
from pathlib import Path
import argparse
import math
import re

from common import CACHE,HERE,OUT,SOCCER,guard,save,load
import snapshots as snap

TAG="press-windows"
GATES=("pattern","team","press","support","result","boundary")
OBSERVATIONS=("take","active","for","against","same")
CLOCK=re.compile(r"^(\d+):([0-5]\d):([0-5]\d)\.(\d{1,3})$")


def need(condition,why):
    if not condition:
        raise ValueError(why)


def stamp(e):
    m=CLOCK.fullmatch(e["timestamp"])
    need(m,"bad period timestamp")
    h,minute,s,frac=m.groups()
    return ((int(h)*60+int(minute))*60+int(s))*1000+int(frac.ljust(3,"0"))


class Timeline:
    def __init__(self,events):
        periods=defaultdict(list)
        self.end={}
        self.rows={}
        self.times={}
        self.reordered=0
        self.multi=0
        for e in events:
            p=e["period"]
            if p>4:
                continue
            periods[p].append((stamp(e),e["index"],e))
        for p,rows in periods.items():
            self.reordered+=sum(a[0]>b[0]for a,b in zip(rows,rows[1:]))
            rows.sort(key=lambda a:(a[0],a[1]))
            self.rows[p]=rows
            self.times[p]=[t for t,_,_ in rows]
            ends=[t for t,_,e in rows if e["type"]["name"]=="Half End"]
            if ends:
                self.end[p]=max(ends)
            self.multi+=len(set(ends))>1

    def following(self,e):
        p=e["period"]
        start=stamp(e)
        if self.end.get(p,-1)<start+10_000:
            return None
        times=self.times[p]
        left=bisect_right(times,start)
        right=bisect_right(times,start+10_000)
        return [(t-start,q)for t,i,q in self.rows[p][left:right]if i>e["index"]]


def outcomes(anchor,following):
    own=anchor["team"]["id"]
    next_at={k:0 for k in OBSERVATIONS}
    quality=0.
    for delay,e in following:
        need(0<delay<=10_000 and anchor["period"]==e["period"],"incorrect event window")
        team=e["team"]["id"]
        side=e["possession_team"]["id"]
        action=e["type"]["name"]
        if delay<=5_000 and side!=own:
            if not next_at["take"]:
                next_at["take"]=delay
            if (not next_at["active"] and team==side and action in ("Pass","Carry","Shot")
                    and e["play_pattern"]["name"] in ("Regular Play","From Counter")):
                next_at["active"]=delay
        if action!="Shot":
            continue
        target="for" if team==own else "against"
        if not next_at[target]:
            next_at[target]=delay
        if team==own and e["possession"]==anchor["possession"] and not next_at["same"]:
            next_at["same"]=delay
            quality=float(e["shot"]["statsbomb_xg"])
            need(0<=quality<=1,"shot value out of range")
    return dict(**next_at,quality=quality)


def context(frame,q,inside):
    """Only the originally observed player positions and the two plan verdicts."""
    owner=frame["p"][frame["owner"]-1]
    x,y=owner[-2:]
    near=q["nearest"]
    need(near is not None and math.isfinite(near) and near>=0,"nearest defender")
    need((q["press"]=="met")== (near<=3 and q["close"]>=2),"unexpected pressure rule")
    need((q["support"]=="met")== (q["count"]>=2),"unexpected support rule")
    return dict(press=int(q["press"]=="met"),support=int(q["support"]=="met"),
                attack=q["attack"],defend=q["defend"],near=near,zone=min(5,max(0,int(x/17.5))),
                width=bisect_right([10,22],min(y,68-y)),inside=inside)


def review(key,events,shots,compute,reference):
    # Restrict the existing JS runner to the same frozen one-instant input as snapshots.py.
    need(len(events)==len({e["id"]for e in events})==len({e["index"]for e in events}),"duplicate event")
    by_id={s["event_uuid"]:s for s in shots}
    need(len(by_id)==len(shots),"duplicate freeze")
    examples=[]
    for e in events:
        if (e["period"]>4 or e["type"]["name"]!="Pass" or "type" in e["pass"] or
                e["id"]not in by_id):
            continue
        shot=by_id[e["id"]]
        frame,error=snap.freeze(e,shot)
        if error is None:
            examples.append((frame,e,shot))
    judged=compute(key,[x[0]for x in examples])
    timeline=Timeline(events)
    audits=[]
    held=Counter()
    samples=[]
    for (frame,e,shot),q in zip(examples,judged,strict=True):
        if q is None:
            continue
        origin=frame["p"][frame["owner"]-1][-2:]
        inside=snap.circle(shot,origin)
        result=e["pass"].get("outcome",{}).get("name")
        success=None if result in ("Unknown","Injury Clearance")else result is None
        regular=e["play_pattern"]["name"]=="Regular Play"
        audits.append(dict(**q,inside=inside,regular=regular,success=success,pressure=e.get("under_pressure",False)))
        follow=timeline.following(e)
        flags=(regular,e["team"]["id"]==e["possession_team"]["id"],
               q["press"]in ("met","adjust"),q["support"]in ("met","adjust"),success is not None,follow is not None)
        if not all(flags):
            held[GATES[flags.index(False)]]+=1
            continue
        scene=context(frame,q,inside)
        labels=outcomes(e,follow)
        samples.append(dict(owner=e["team"]["id"],possession=e["possession"],period=e["period"],
                            time=stamp(e),order=e["index"],**scene,**labels,failed=int(not success)))
    before=(audits,[a for a in audits if a["inside"]],[a for a in audits if a["regular"]])
    for field,subset in zip(("all","completeCircle","regular"),before):
        need(snap.reduction(subset)==reference[field],(key,field,"original snapshot totals changed"))
    need(len(audits)==reference["summary"].get("assessed",0)==sum(held.values())+len(samples),"window accounting")
    audit=dict(assessed=len(audits),eligible=len(samples),**{k:held[k]for k in GATES},
               reversedTimes=timeline.reordered,splitEnds=timeline.multi,
               withoutEnd=len(timeline.times)-len(timeline.end))
    return audit,sorted(samples,key=lambda a:(a["period"],a["time"],a["order"]))


def run(limit=None):
    files=[Path(__file__),HERE/"PRESS_OUTCOMES.md",HERE/"snapshots.py",HERE/"snapshot.mjs",
           *(SOCCER/"web").glob("*.mjs")]
    revision=guard(TAG,files) if limit is None else "trial"
    completion=load(OUT/"snapshot-completion.json")
    keys=completion["included"]
    need(len(keys)==425 and set(completion["excluded"])=={"3845506"},"different 360 population")
    total=Counter()
    with snap.engine()as compute:
        for i,k in enumerate(keys[:limit],1):
            cached=CACHE/TAG/(k+".json")
            dest=OUT/TAG/(k+".json")
            source=load(OUT/snap.TAG/(k+".json"))
            need(source["revision"]==completion["revision"],"earlier snapshot revision")
            if dest.is_file() and cached.is_file()and limit is None:
                record=load(dest)
                need(record["revision"]==revision and record["key"]==k,"obsolete window record")
            else:
                events=load(snap.BASE/"events"/(k+".json"))
                frames=load(snap.BASE/"three-sixty"/(k+".json"))
                audit,rows=review(k,events,frames,compute,source)
                record=dict(key=k,revision=revision,group=source["group"],input=audit)
                if limit is None:
                    save(cached,dict(revision=revision,rows=rows))
                    save(dest,record)
            total.update(record["input"])
            if i<4 or i%25==0:
                print(i,k,total["assessed"],total["eligible"],flush=True)
    if limit is None:
        need(total["assessed"]==322_028,"total observed passes")
    print(dict(total))


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--trial",type=int)
    run(cli.parse_args().trial)

