"""Compare the timing, geometry and labelling of the same passes from two public providers."""
from __future__ import annotations

import argparse
from collections import Counter,defaultdict
from dataclasses import dataclass
import math
import time
import numpy as np

from common import HERE,OUT,guard,save,load
from fixture_sources import SB,wy_map,sb_pair,ordered
from fixture_events import PERIODS,elapsed
from fixture_profile import wyscout
from matchers import assign

TAG="source-passes-v2"
BANNED={"Throw-in","Free Kick","Goal Kick","Corner"}
CONFIG={
    "main":(1.5,5.), "tight":(.5,3.), "wide":(3.,8.), "time":(1.5,None),
    "wrongClock":(1.5,5.), "wrongTeam":(1.5,5.), "after":(1.5,5.), "prefix":(1.5,5.),
}


def version():
    return guard(TAG,[HERE/f for f in ("source_pass.py","PASS_SOURCES.md","fixture_sources.py",
                                        "fixture_profile.py","fixture_events.py","matchers.py")])


@dataclass(frozen=True)
class Touch:
    key:int
    team:str
    t:float
    start:tuple
    end:tuple|None
    success:bool|None
    counter:bool|None


def read_wy(events,fixture):
    sides={s["teamId"]:k for k,s in zip("HA",ordered(fixture))}
    parts=defaultdict(list)
    for i,e in enumerate(events):
        if e["eventId"]!=8 or e["matchPeriod"]=="P":continue
        positions=e["positions"]
        mark={tag["id"]for tag in e["tags"]}
        unknown=len(positions)==1 and not mark
        if not unknown and (len(positions)!=2 or (1801 in mark)==(1802 in mark)):
            raise ValueError("pass accuracy mark")
        def xy(s):return s["x"]*1.05,s["y"]*.68
        parts[PERIODS.index(e["matchPeriod"])].append(Touch(i,sides[e["teamId"]],e["eventSec"],
                    xy(positions[0]),None if unknown else xy(positions[1]),
                    None if unknown else 1801 in mark,None if unknown else 1901 in mark))
    return parts


def read_sb(events,fixture):
    sides={fixture[a+"_team"][a+"_team_id"]:s for a,s in (("home","H"),("away","A"))}
    parts=defaultdict(list)
    def xy(q):return q[0]*105/120,q[1]*68/80
    for i,e in enumerate(events):
        if e["type"]["name"]!="Pass"or e["period"]==5:continue
        p=e["pass"]
        if p.get("type",{}).get("name")in BANNED:continue
        parts[e["period"]].append(Touch(i,sides[e["team"]["id"]],elapsed(e["timestamp"]),
                         xy(e["location"]),xy(p["end_location"]),not p.get("outcome"),
                         e["play_pattern"]["name"]=="From Counter"))
    return parts


def one_team(a,b,offset,tol,radius):
    if not a or not b:return []
    ta=np.array([q.t for q in a])
    tb=np.array([q.t for q in b])
    diff=np.abs(ta[:,None]-(tb+offset)[None,:])
    ok=diff<=tol+1e-7
    cost=diff/tol
    if radius is not None:
        left,right=np.nonzero(ok)
        d1=np.array([q.start for q in a])[left]
        d2=np.array([q.start for q in b])[right]
        dist=np.linalg.norm(d1-d2,axis=1)
        ok[left,right]=dist<=radius+1e-7
        cost[left,right]+=dist/radius
    return [(a[i],b[j])for i,j in assign(np.where(ok,cost,np.inf))]


def paired(a,b,offset,tol,radius,reverse=False):
    pairs=[]
    for i in range(2):
        pairs.extend(one_team([r for r in a if r.team=="HA"[i]],
                              [r for r in b if r.team=="HA"[1-i if reverse else i]],
                              offset,tol,radius))
    return pairs


def calibration(a,b):
    rows=paired([r for r in a if r.t<300],[r for r in b if r.t<300],0.,10.,5.)
    return (float(np.median([x.t-y.t for x,y in rows]))if len(rows)>=12 else 0.),len(rows)


def direction(p,q):
    (x,y),(u,v)=[(s.end[0]-s.start[0],s.end[1]-s.start[1])for s in (p,q)]
    l=math.hypot(x,y)
    k=math.hypot(u,v)
    if min(l,k)<5:return None
    return int(x*u+y*v>=l*k*math.cos(math.pi/6))


def compare(a,b,arm,lag):
    tol,radius=CONFIG[arm]
    if arm in ("after","prefix"):
        a=[v for v in a if v.t>=300]
        b=[v for v in b if v.t>=300]
    shift=lag if arm=="prefix"else 60. if arm=="wrongClock"else 0.
    hits=paired(a,b,shift,tol,radius,arm=="wrongTeam")
    counts=Counter(wy=len(a),sb=len(b),pairs=len(hits),wyTag=sum(r.counter is True for r in a),
                   sbTag=sum(r.counter for r in b),wyOk=sum(r.success is True for r in a),
                   sbOk=sum(r.success for r in b))
    cross=Counter()
    delays=[]
    starts=[]
    ends=[]
    ids=[]
    for p,q in hits:
        d=abs(p.t-q.t-shift)
        start=math.dist(p.start,q.start)
        delays.append(d)
        starts.append(start)
        ids.append([p.key,q.key])
        if d>tol+1e-7 or (radius is not None and start>radius+1e-7):raise ValueError("out of bounds")
        if p.success is None:
            counts["noPairLabels"]+=1
            continue
        for topic,x,y in (("counter",p.counter,q.counter),("success",p.success,q.success)):
            cross[topic+("Both" if x and y else "Wy" if x else "Sb" if y else "None")]+=1
        if p.success and q.success:
            end=math.dist(p.end,q.end)
            ends.append(end)
            counts["end5"]+=int(end<=5)
            match=direction(p,q)
            if match is not None:
                counts["angles"]+=1
                counts["near"]+=match
    if len(hits)!=len({p.key for p,_ in hits}) or len(hits)!=len({q.key for _,q in hits}):raise ValueError("repeat")
    for topic in ("counter","success"):
        cells={topic+k:cross[topic+k]for k in ("Both","Wy","Sb","None")}
        if sum(cells.values())+counts["noPairLabels"]!=len(hits):raise ValueError("incomplete agreement")
        counts.update(cells)
    counts.update(endCount=len(ends))
    if any(q.success is None for q in a):counts["unknown"]=sum(q.success is None for q in a)
    return dict(counts=dict(counts),delay=delays,start=starts,end=ends,
                **(dict(ids=ids)if arm in ("main","prefix")else{}))


def process(gid,a,b):
    if a.keys()!=b.keys()or len(a) not in (2,4):raise ValueError("missing periods",gid)
    results=[]
    for i in sorted(a):
        x,y=a[i],b[i]
        off,n=calibration(x,y)
        measures={arm:compare(x,y,arm,off)for arm in CONFIG}
        results.append(dict(period=i,tune=n,lag=off,scores=measures))
    return results


def files(gid):
    return OUT/TAG/(str(gid)+".json")


def read(gid,sig):
    row=load(files(gid))
    if row["gid"]!=gid or row["version"]!=sig:raise ValueError("source pairing version")
    return row


def main():
    parser=argparse.ArgumentParser()
    parser.parse_args()
    sig=version()
    other=sb_pair()
    fixtures={q["wyId"]:(k,q)for k,q in wy_map().items()if k in other}
    t=time.monotonic()
    completed=0
    for gid,stream in wyscout():
        if gid not in fixtures:continue
        key,fixture=fixtures[gid]
        comp=key[0]
        pair=other[key]
        sb_id=pair["match_id"]
        if pair["match_date"]!=fixture["dateutc"][:10]:raise ValueError("wrong date")
        if not files(gid).exists():
            raw=load(SB/f"events/{sb_id}.json")
            res=process(gid,read_wy(stream,fixture),read_sb(raw,pair))
            save(files(gid),dict(gid=gid,other=sb_id,competition=comp,version=sig,phases=res))
        row=read(gid,sig)
        if row["other"]!=sb_id or row["competition"]!=comp:raise ValueError("different series")
        completed+=1
        if not completed%20:print(completed,comp,round(time.monotonic()-t,2),flush=True)
    assert len(other)==len(fixtures)==completed==100


if __name__=="__main__":
    main()

