"""Geometry-only association of two public goalkeeper descriptions. No event times on the charts."""
from __future__ import annotations

from collections import Counter
from itertools import groupby
import math
import time

import numpy as np
from scipy.optimize import linear_sum_assignment
from scipy.spatial.distance import cdist

from common import HERE,CACHE,OUT,RAW,save,load,guard,file_hash
import distribution_index as records
from distribution_index import require,EDITIONS,roster
import fifa_events as anchors
from snapshots import norm

TAG="delivery-associations"
GATES=(2,3,5,8,12)
MODES=("paired","mirror","rotate","opposition")
SOURCE=("all","goal","free","rest")
KINDS=("ok","throw","hand","short","direct","build")
BODIES={"Left Foot":"feet","Right Foot":"feet","Keeper Arm":"throw","Drop Kick":"hand"}


def version():
    return guard(TAG,[HERE/k for k in ("DISTRIBUTION_LINK.md","DISTRIBUTION_INPUT.md","distribution_index.py",
             "distribution_match.py","distribution_input.py","fifa_reference.py","fifa_events.py",
             "snapshots.py","common.py")])


def path(year,seq):return CACHE/TAG/str(year)/f"{seq:02}.json"


def report(year):return OUT/TAG/f"{year}.json"


def signature(year,rev):
    return dict(code=rev,match=file_hash(records.path(year)),year=year,role=records.version(),prior=anchors.version())


def dependencies(doc):
    key=doc["game"]["id"]
    return dict(id=key,events=file_hash(roster.sb_path(key,"events")),existing=file_hash(anchors.path(key)))


def event(e):
    q=e["pass"]
    success=q.get("outcome")is None
    receiver=q.get("recipient",{}).get("id")
    require(not success or receiver is not None,"successful keeper pass must name a receiver")
    a,b=map(norm,(e["location"],q["end_location"]))
    require(all(-.5<=x<=105.5 and -.5<=y<=68.5 for x,y in (a,b)),"ball on pitch or boundary")
    play=q.get("type",{}).get("name")
    return dict(form=BODIES.get(q.get("body_part",{}).get("name"),"other"),
        type={"Goal Kick":"goal","Free Kick":"free"}.get(play,"rest"),ok=success,start=list(a),end=list(b),
        named=receiver is not None,unknown=q.get("outcome",{}).get("name")in ("Unknown","Injury Clearance"),
        key=e["id"],i=e["index"],actor=e["player"]["id"],recipient=receiver)


def fetch(rows):
    first,second=rows
    key=first["game"]["id"]
    require(key==second["game"]["id"],"single fixture")
    root=load(roster.sb_path(key,"events"))
    prior=anchors.read(key,anchors.version())
    output={}
    keys=set()
    for team in rows:
        code=team["game"]["team"]
        seq=[e for e in root if e["period"]<=4 and e["type"]["name"]=="Pass"and
             e["team"]["id"]==code and e.get("position",{}).get("name")=="Goalkeeper"]
        require(all(e["player"]["id"]in team["roles"]for e in seq),"keeper identity when passing")
        require(all(p["index"]<q["index"]for p,q in zip(seq,seq[1:])),"record order")
        values=[event(e)for e in seq]
        require(len(values)>1,"control can shift at least one pass")
        index=next(k for k in prior["teams"]if k["code"]==code)
        require(index is not None,"existing event index")
        output[code]=values
        for item in values:
            require(item["key"]not in keys,"unique pass")
            keys.add(item["key"])
    return output


def points(records):
    z=np.array([p["start"]+p["end"]for p in records],float).reshape(len(records),4)
    require(np.isfinite(z).all(),"two valid endpoints")
    return z


def control(actual,opponent,kind):
    if kind=="opposition":return opponent
    z=actual.copy()
    if kind=="mirror":z[:,[1,3]]=68.-z[:,[1,3]]
    elif kind=="rotate":z[:,2:]=np.roll(z[:,2:],-1,axis=0)
    else:require(kind=="paired","known comparison")
    return z


def solve(left,right,gate):
    a=cdist(left[:,:2],right[:,:2])
    b=cdist(left[:,2:],right[:,2:])
    valid=(a<=gate)&(b<=gate)
    weight=valid*(2.*gate*(min(valid.shape)+1)-a-b)
    i,j=linear_sum_assignment(weight,maximize=True)
    take=valid[i,j]
    i,j=i[take],j[take]
    cost=float((a[i,j]+b[i,j]).sum())
    pairs=[]
    for x,y in zip(i,j,strict=True):
        pairs.append(dict(lhs=int(x),rhs=int(y),unique=bool(valid[x].sum()==1 and valid[:,y].sum()==1),
           begin=round(float(a[x,y]),7),finish=round(float(b[x,y]),7)))
    return pairs,cost


def compare(a,b,gate):
    pairs,cost=solve(a,b,gate)
    swapped,other=solve(b,a,gate)
    require(len(swapped)==len(pairs) and abs(cost-other)<1.e-7,"order-invariant cardinality and cost")
    return pairs


def signals(record):
    x,y=record["start"]
    u,v=record["end"]
    dist=math.hypot(x-u,y-v)
    return dict(ok=record["ok"],throw=record["form"]=="throw",hand=record["form"]=="hand",short=dist<=25,
        direct=dist>=25 and u-x>=20,
        build=x<35 and u<=52.5 and dist<=25 and record["ok"]and record.get("named",True))


def totals(official,observed,pairs):
    a=[signals(e)for e in official]
    b=[signals(e)for e in observed]
    count=[]
    for strict in (False,True):
        relevant=[p for p in pairs if not strict or p["unique"]]
        for k in KINDS:
            left=sum(x[k]for x in a)
            right=sum(x[k]for x in b)
            ref=sum(a[p["lhs"]][k]for p in relevant)
            calls=sum(b[p["rhs"]][k]for p in relevant)
            tp=sum(a[p["lhs"]][k]and b[p["rhs"]][k]for p in relevant)
            count.append(dict(kind=k,strict=int(strict),n=len(relevant),allF=left,allS=right,f=ref,s=calls,
                         both=tp,neither=len(relevant)-ref-calls+tp))
    return count


def within(official,observed,pairs):
    counts=[]
    for scope in SOURCE:
        ix=[j for j,e in enumerate(observed)if scope=="all"or e["type"]==scope]
        joined=[r for r in pairs if r["rhs"]in ix]
        q=Counter()
        for p in joined:
            x,y=signals(official[p["lhs"]]),signals(observed[p["rhs"]])
            q.update(same=int(x["ok"]==y["ok"]),both=int(x["ok"]and y["ok"]),
               f=int(x["ok"]),s=int(y["ok"]),buildF=int(x["build"]),buildS=int(y["build"]),
               shared=int(x["build"]and y["build"]))
        counts.append(dict(group=scope,n=len(ix),ok=sum(observed[i]["ok"]for i in ix),
                 build=sum(signals(observed[i])["build"]for i in ix),paired=len(joined),
                 unique=sum(int(p["unique"])for p in joined),**{k:q[k]for k in
                 ("same","both","f","s","buildF","buildS","shared")}))
    return counts


def examine(team,observed,second):
    official=team["rows"]
    left=points(official)
    right=points(observed)
    opponent=points(second)
    gates=[]
    chosen=None
    for mode in MODES:
        ref=control(right,opponent,mode)
        earlier=0
        for gate in GATES:
            linked=compare(left,ref,gate)
            require(len(linked)>=earlier,"nondecreasing association")
            earlier=len(linked)
            gates.append(dict(mode=mode,gate=gate,n=len(left),m=len(ref),pairs=len(linked),
                        unique=sum(p["unique"]for p in linked)))
            if gate==5 and mode=="paired":chosen=linked
    require(chosen is not None,"registered threshold")
    other=dict(records=len(observed),named=sum(r["named"]for r in observed),
       completeS=sum(r["ok"]for r in observed),unknown=sum(r["unknown"]for r in observed),
       throwS=sum(r["form"]=="throw"for r in observed),handS=sum(r["form"]=="hand"for r in observed),
       feetS=sum(r["form"]=="feet"for r in observed),otherS=sum(r["form"]=="other"for r in observed))
    return dict(game=team["game"],stats=dict(**team["stats"],**other),gates=gates,
              row=totals(official,observed,chosen),play=within(official,observed,chosen),
              linked=chosen,events=observed)


def cached(year,seq,expected):
    d=load(path(year,seq))
    require(d["source"]==expected and len(d["teams"])==2 and
        all(w["game"]["match"]==seq for w in d["teams"]),"same team inputs and counts")
    return d["teams"]


def verify(results):
    for side in results:
        q=side["stats"]
        rows=side["play"]
        require(q["records"]==sum(q[k]for k in ("handS","throwS","feetS","otherS"))and
                q["completeS"]<=q["named"]<=q["records"],"pass categories")
        require(all(rows[0][k]==sum(p[k]for p in rows[1:])for k in rows[0]if k!="group"),
                "pass-type subgroups")
        require(len(side["gates"])==len(MODES)*len(GATES)and
                len(side["row"])==2*len(KINDS),"paired scopes")
        for r in side["row"]:
            require(0<=r["both"]<=min(r["f"],r["s"])and r["f"]<=r["allF"]and r["s"]<=r["allS"]
                and r["neither"]>=0,"common positives")


def read(year):
    item=load(report(year))
    require(item["signature"]==signature(year,version()),"keeper association studies unchanged")
    games=records.read(year)
    out=[]
    for info in games[::2]:
        seq=info["game"]["match"]
        rev=dependencies(info)
        require(item["digests"][str(seq)]==file_hash(path(year,seq)),"same linked results")
        group=cached(year,seq,dict(study=item["signature"],**rev))
        verify(group)
        out.extend(group)
    require(len(out)==128,"64 full fixtures")
    return out


def main():
    start=time.monotonic()
    rev=version()
    for year in EDITIONS:
        if not report(year).exists():
            stamp=signature(year,rev)
            digests={}
            for k,group in groupby(records.read(year),lambda x:x["game"]["match"]):
                rows=list(group)
                p=path(year,k)
                record=dict(study=stamp,**dependencies(rows[0]))
                if not p.exists():
                    values=fetch(rows)
                    a,b=[values[w["game"]["team"]]for w in rows]
                    pair=[examine(rows[0],a,b),examine(rows[1],b,a)]
                    verify(pair)
                    save(p,dict(source=record,teams=pair))
                cached(year,k,record)
                digests[str(k)]=file_hash(p)
                if k%16==0:print(year,k,round(time.monotonic()-start,2),flush=True)
            require(stamp==signature(year,rev)and rev==version(),"same rule after matching")
            save(report(year),dict(signature=stamp,digests=digests))
        entries=read(year)
        print(year,*[sum(x["stats"][k]for x in entries)for k in ("charts","records")],
                sum(len(x["linked"])for x in entries),flush=True)


if __name__=="__main__":main()

