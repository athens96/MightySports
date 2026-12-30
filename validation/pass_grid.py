"""Separate sampling from distance with the installed coordinate detector. No event-file input."""
from __future__ import annotations

import argparse
from collections import Counter
import math
import time

import numpy as np

from common import HERE,CACHE,SOCCER,guard,load,save,file_hash
from feeds import BASE,games,source
from football.possession import CoordinateLog,contact_radius
import playback as play

TAG="pass-clocks"
R10,R5=contact_radius(10),contact_radius(5)
TIMERS={"native":(10,R10),"wide":(10,R5),"firstNear":(5,R10),"first":(5,R5),
        "secondNear":(5,R10),"second":(5,R5)}
MIXES={"either":(("first","second"),1),"both":(("first","second"),2),
       "early":(("wide","first","second"),1),"vote":(("wide","first","second"),2)}
ALL=(*TIMERS,*MIXES)
LIVE={"native":10,"first":5}
FLOAT=1.e-6


def version():
    if (R10,R5)!=(.85,1.55):
        raise RuntimeError("installed engine changed")
    return guard(TAG,[HERE/f for f in ("pass_grid.py","PASS_GRID.md","playback.py","feeds.py")]+
                 [SOCCER/"tools/coordinate_match.py",*sorted((SOCCER/"src/football").glob("*.py"))])


def variants():
    for key in games():
        for seen in ((True,False)if source(key)=="skill"else (False,)):
            yield key,seen


def tag(key,seen):
    if source(key)!="skill" and seen:
        raise ValueError("missing camera visibility")
    return key+("-seen"if seen else "-full")


def destination(key,seen):
    return CACHE/TAG/(tag(key,seen)+".json")


def signature(key,seen,rev):
    return dict(program=rev,manifest=file_hash(BASE/(key+".json")),positions=file_hash(BASE/(key+".npz")),
                native={k:file_hash(play.path(key,hz,seen))for k,hz in LIVE.items()})


def first_in_bucket(t):
    at=np.floor(np.asarray(t)*5.+FLOAT).astype(np.int64)
    if len(at)==0 or np.any(np.diff(at)<0)or (len(at)>2 and np.any(at[2:]==at[:-2])):
        raise ValueError("invalid 10Hz time base")
    return np.r_[True,at[1:]!=at[:-1]]


class Trace(CoordinateLog):
    """Log contact and the timestamp that made it knowable without altering any decision."""
    def __init__(self,hz,radius):
        super().__init__(hz)
        self.radius=radius
        self.frames=0
        self.owners=0
        self.reviews=0
        self.contacts=[]

    def step(self,frame):
        self.frames+=1
        self.owners+=frame["owner"] is not None
        super().step(frame)

    def review(self,row,velocity,known):
        self.reviews+=1
        last=self.contact
        super().review(row,velocity,known)
        if self.contact is not last:
            if self.contact.time!=row["t"]or self.contact.tag!=row["owner"]or known<=row["t"]:
                raise ValueError("contact trace is not aligned")
            self.contacts.append([row["scene"],row["t"],self.contact.tag,known])

    def payload(self):
        cut=[{k:e[k]for k in ("scene","side","track","other","from","t","known")}for e in self.events if e["type"]=="pass"]
        return dict(frames=self.frames,owners=self.owners,reviews=self.reviews,
                    contacts=self.contacts,passes=cut,turnovers=sum(e["type"]=="turnover"for e in self.events))


def equivalent(a,b):
    return (all(a[k]==b[k]for k in ("scene","side","track","other"))and
            all(abs(a[k]-b[k])<=.4+FLOAT for k in ("from","t")))


def merge(results,order,votes):
    """Process evidence strictly in confirmation order. Never look at future signals."""
    if not 1<=votes<=len(order)or len(set(order))!=len(order):
        raise ValueError("vote definition")
    ordered=sorted(((r["known"],j,i,r)for j,name in enumerate(order)
                    for i,r in enumerate(results[name]["passes"])),key=lambda x:x[:3])
    waiting=[]
    marks=Counter()
    emitted=[]
    period=None
    end=-math.inf
    for known,j,i,e in ordered:
        if not e["from"]<e["t"]<known:
            raise ValueError("noncausal proposal")
        if period!=e["scene"]:
            if period is not None and e["scene"]<=period:
                raise ValueError("mixed periods")
            marks["pending"]+=len(waiting)
            waiting=[]
            period=e["scene"]
            end=-math.inf
        if e["from"]<end-FLOAT:
            marks["overlap"]+=1
            continue
        # No later same-event vote can arrive after its reception + 400 ms
        # plus the longest confirmation step allowed by the combined clocks.
        live=[q for q in waiting if q["first"]["t"]+.4+1.55/5+FLOAT>=known]
        marks["pending"]+=len(waiting)-len(live)
        waiting=live
        q=next((x for x in waiting if j not in x["signals"] and equivalent(x["first"],e)),None)
        if q is None:
            q=dict(first=e,signals=[])
            waiting.append(q)
        q["signals"].append(j)
        if len(q["signals"])>=votes:
            ref=q["first"]
            winner=dict(ref,known=known)
            if winner["from"]<end-FLOAT or winner["t"]>=known:
                raise ValueError("overlapping output")
            emitted.append(winner)
            end=winner["t"]
            waiting.remove(q)
            kept=[x for x in waiting if x["first"]["from"]>=end-FLOAT]
            marks["conflict"]+=len(waiting)-len(kept)
            waiting=kept
    marks["pending"]+=len(waiting)
    if len(ordered)!=sum(marks.values())+votes*len(emitted):
        raise ValueError("reused input")
    return dict(passes=emitted,proposals=len(ordered),pending=marks["pending"],blocked=marks["overlap"]+marks["conflict"])


def check_base(key,seen,reader,version):
    for kind,hz in LIVE.items():
        data=load(play.path(key,hz,seen))
        test=reader[kind]
        if (data["key"],data["rate"],data["visible"],data["version"]["impl"])!=(key,hz,seen,version):
            raise ValueError("wrong baseline")
        if [dict(e,id=f"v{j}")for j,e in enumerate(test.events)]!=data["events"]:
            raise ValueError("failed to reproduce events")
        if test.frames!=data["counts"]["frames"] or test.owners!=data["counts"]["owner"]:
            raise ValueError("different contact opportunities")


def replay(key,seen,rev,previous):
    metadata=load(BASE/(key+".json"))
    t,period,_=play.selected(metadata,10,seen)
    f,p,_=play.selected(metadata,5,seen)
    group=first_in_bucket(t)
    if not np.array_equal(t[group],f)or not np.array_equal(period[group],p):
        raise ValueError("not the same primary clock")
    logs={k:Trace(*v)for k,v in TIMERS.items()}
    activity={}
    for index,(sample,a) in enumerate(zip(play.observations(metadata,10,seen),group,strict=True)):
        if abs(sample["t"]-t[index])>1e-7:
            raise ValueError("unmatched time base")
        ball=sample["b"][4:] or None
        actor=play.identified(sample["p"],ball,R5,.25)
        if sample["owner"] is not None and sample["owner"]!=actor:
            raise ValueError("wider radius changed active player")
        broad=dict(sample,owner=actor)
        logs["native"].step(sample)
        logs["wide"].step(broad)
        k="first"if a else "second"
        logs[k+"Near"].step(sample)
        logs[k].step(broad)
    check_base(key,seen,logs,previous)
    for k,l in logs.items():
        activity[k]=l.payload()
    for name,(sources,n)in MIXES.items():
        activity[name]=merge(activity,sources,n)
    return dict(key=key,seen=seen,source=metadata["source"],title=metadata["title"],
                version=signature(key,seen,rev),methods=activity)


def read(key,seen,rev):
    d=load(destination(key,seen))
    if (d["key"],d["seen"],d["version"])!=(key,seen,signature(key,seen,rev))or tuple(d["methods"])!=ALL:
        raise ValueError("different run or data")
    q=d["methods"]
    for a,b in (("first","firstNear"),("second","secondNear"),("native","wide")):
        if (q[a]["frames"],q[a]["reviews"])!=(q[b]["frames"],q[b]["reviews"]):
            raise ValueError("contact gates altered sample time")
    for field in ("frames","owners"):
        if (q["native"][field]!=q["firstNear"][field]+q["secondNear"][field]or
           q["wide"][field]!=q["first"][field]+q["second"][field]):
            raise ValueError("grid partition")
    for name,(sources,n)in MIXES.items():
        if q[name]!=merge(q,sources,n):
            raise ValueError("irreproducible merge")
    return d


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("keys",nargs="*")
    keys=parser.parse_args().keys
    if set(keys)-set(games()):
        raise ValueError("unknown game")
    rev=version()
    original=play.versions()
    start=time.monotonic()
    for key,seen in variants():
        if keys and key not in keys:
            continue
        out=destination(key,seen)
        if not out.exists():
            save(out,replay(key,seen,rev,original))
        result=read(key,seen,rev)
        print(key,seen,*(len(result["methods"][m]["passes"])for m in ALL),round(time.monotonic()-start,1),flush=True)
    assert rev==version()and original==play.versions()


if __name__=="__main__":
    main()

