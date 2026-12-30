"""Audit the live default spatial checks against source player possession and full tracking.

This compares rule satisfaction. The data contain no private coach instructions.
Full coordinates include extrapolated positions. Report all unresolved ticks.
"""
from __future__ import annotations

import argparse
import collections
import math

import numpy as np

from common import CACHE,OUT,load,save,ratio
from feeds import BASE,games,source
from live_plan import CROSS,TARGET,group
from reference import read

CHECKS=("support","wide","press","compact")
ACTIVE={"met","adjust"}


def official(meta):
    # Unique owner at interior 1-second ticks, left-closed/right-open.
    refs=read(meta)["possession"]
    cells=collections.defaultdict(list)
    for q in refs:
        for t in range(math.ceil(q["start"]),math.ceil(q["end"])):
            cells[q["scene"],t].append(q)
    return cells


def rule(name,a,team,owner,coords):
    if len(team)!=11 or len(a)!=10:
        return None
    origin=coords[owner]
    if not np.isfinite(origin).all()or not (0<=origin[0]<=105 and 0<=origin[1]<=68):
        return None
    if name=="wide":
        width=float(np.ptp(coords[a,1]))
        edge=origin[1]<68/3 or origin[1]>136/3
        return bool(width>=36 and edge),round(width,2)
    if name=="compact":
        depth=float(np.ptp(coords[a,0]))
        return bool(depth<=30),round(depth,2)
    distances=sorted(math.dist(coords[i],origin)for i in team if i!=owner)
    if name=="support":
        n=sum(d<=16 for d in distances)
        return n>=2,n
    if name=="press":
        return distances[0]<=3 and distances[1]<=6,[round(d,2)for d in distances[:2]]
    raise ValueError(name)


def members(meta,coords):
    active=collections.defaultdict(list)
    outfield=collections.defaultdict(list)
    for i,p in enumerate(meta["players"],1):
        x,y=coords[i]
        if not (0<=x<=105 and 0<=y<=68):
            continue
        active[p["side"]].append(i)
        if not p["keeper"]:
            outfield[p["side"]].append(i)
    return active,outfield


def bucket(n):
    return "10" if n==10 else "8-9" if n>=8 else "6-7" if n>=6 else "0-5"


def summary(rows):
    total=len(rows)
    pred=[q for q in rows if q["status"]in ACTIVE]
    aligned=[q for q in pred if q["same"]]
    pairs=collections.Counter()
    for q in pred:
        pairs[q["status"]=="met",q["should"]]+=1
    tp=pairs[True,True]
    fp=pairs[True,False]
    fn=pairs[False,True]
    tn=pairs[False,False]
    equal=tp+tn
    positive=sum(q["should"]for q in rows)
    return dict(total=total,metRef=positive,answered=len(pred),sameOwner=len(aligned),tp=tp,fp=fp,fn=fn,tn=tn,
                pendingMet=positive-tp-fn,pendingAdjust=total-positive-fp-tn,
                equal=equal,sameEqual=sum((q["status"]=="met")==q["should"]for q in aligned),
                coverage=ratio(len(pred),total),agree=ratio(equal,len(pred)),confirmed=ratio(tp,tp+fp),
                adjustment=ratio(tn,tn+fn))


def pair_stats(group_rows):
    group_rows=[q for q in group_rows if q["same"]and q["fullSame"]and
                q["status"]in ACTIVE and q["full"]in ACTIVE]
    return dict(shared=len(group_rows),changed=sum(q["status"]!=q["full"] for q in group_rows),
                falseMet=sum(q["status"]=="met"and q["full"]=="adjust"for q in group_rows),
                falseAdjust=sum(q["status"]=="adjust"and q["full"]=="met"for q in group_rows))


def audit(key,rate):
    meta=load(BASE/(key+".json"))
    source_refs=official(meta)
    refstats=collections.Counter()
    reports=collections.defaultdict(list)
    with np.load(BASE/(key+".npz"),allow_pickle=False)as doc:
        refxy=doc["xy"]
        ticks={int(round(t)):i for i,t in enumerate(doc["t"])if abs(t-round(t))<1e-6}
    obs,full=[load(TARGET/group(key,rate,vis)/(key+".json"))["decisions"]for vis in (True,False)]
    cross=[load(CROSS/group(key,15-rate,vis)/(key+".json"))["decisions"]for vis in (True,False)]
    discrepancies=[sum(a!=b for a,b in zip(first,second,strict=True))for first,second in zip((obs,full),cross,strict=True)]
    if len(obs)!=len(ticks):
        raise ValueError((key,rate,len(obs),len(ticks)))
    for f,g in zip(obs,full,strict=True):
        scene,t=f[:2]
        if f[:2]!=g[:2]:
            raise ValueError("unaligned samples")
        refs=source_refs.get((scene,t),[])
        if len(refs)!=1:
            refstats["overlap" if refs else "noPossession"]+=1
            continue
        ref=refs[0]
        owner=ref["track"]
        refstats["unique"]+=1
        if f[2]["owner"]is not None:
            refstats["called"]+=1
            refstats["identified"]+=int(f[2]["owner"]==owner)
        coords=np.round(refxy[ticks[t]].astype("f8"),3)
        actors,out=members(meta,coords)
        for name in CHECKS:
            attack=name in ("wide","support")
            side=ref["side"] if attack else ("A"if ref["side"]=="H"else "H")
            j=2 if side=="H"else 3
            test=rule(name,out[side],actors[side],owner,coords)
            if test is None:
                refstats["incomplete-"+name]+=1
                continue
            ok,value=test
            if g[j]["owner"]==owner and g[j][name]!=("met"if ok else "adjust"):
                raise ValueError((key,t,name,ok,g[j],"full implementation disagreement"))
            reports[name].append(dict(t=t,scene=scene,side=side,owner=owner,n=f[j]["n"],
                should=ok,value=value,status=f[j][name],full=g[j][name],same=f[j]["owner"]==owner,
                fullSame=g[j]["owner"]==owner))
    detail={}
    for name,rows in reports.items():
        others=[dict(r,status=r["full"],same=r["fullSame"])for r in rows]
        detail[name]=dict(observed=summary(rows),full=summary(others),paired=pair_stats(rows),
                         byCount={tag:summary([r for r in rows if bucket(r["n"])==tag])for tag in ("0-5","6-7","8-9","10")})
    # A diagnostic decision policy, never substituted for native output.
    # The visible subset can establish a minimum team span. A maximum needs
    # a full team. The here-tested roster assumption is ten outfielders.
    compact=reports["compact"]
    detail["compact"]["guarded"]=summary([
        dict(q,status="wait")if q["status"]=="met"and q["n"]!=10 else q for q in compact])
    return dict(key=key,rate=rate,seconds=len(obs),reference=refstats,results=detail,
                controlledObservedChanges=discrepancies[0],controlledFullChanges=discrepancies[1]),reports


def main(partial):
    for rate in (10,5):
        for key in (k for k in games()if source(k)=="skill"):
            if partial and not (CROSS/group(key,15-rate,False)/(key+".json")).exists():
                continue
            results,rows=audit(key,rate)
            save(CACHE/"plan-scored"/str(rate)/(key+".json"),rows)
            save(OUT/"plan-scored"/str(rate)/(key+".json"),results)
            print(key,rate,results["reference"]["unique"],{k:v["observed"]["confirmed"]for k,v in results["results"].items()},flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--partial",action="store_true")
    main(cli.parse_args().partial)

