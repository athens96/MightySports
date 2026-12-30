"""ACB event-level audit after replay. The supplier's events are not human ground truth."""
from __future__ import annotations

import argparse
from collections import Counter,defaultdict
import math
import numpy as np

from acb import CELLS,PRED,replay_grid
from acb_source import FT,HZ,TRACK,Q,events,fixtures
from common import OUT,HERE,load,save,ratio,rates,summarize,file_hash,guard
from matchers import grouped,rate,binary

TAG="acb-agreement"
KINDS=("pass","screen","switch","drive")
FIELDS=("scene","side","id","to")
TRIALS={"tight":5,"base":15,"loose":25}
SCREENS=("direct","handoff","position","onDef","bigDef")
FIELDS_BY={"screen":SCREENS,"drive":("paintEnd",),"pass":("inbound",)}


def entity(r):
    return tuple(r[k]for k in FIELDS)+(r["t"],)


def predictions(raw):
    items=defaultdict(list)
    for r in raw:
        if r["kind"]not in KINDS:
            continue
        q={k:r.get(k)for k in FIELDS}
        for j in ("t","received","known"):
            if j in r:
                n=round(r[j]*HZ)
                assert abs(n/HZ-r[j])<1e-6
                q[j]=n
        items[r["kind"]].append(q)
    linked={entity(x):x for x in items["switch"]}
    assert len(linked)==len(items["switch"])
    for s in items["screen"]:
        change=linked.pop(entity(s),None)
        s["switch"]=change is not None
        s["switchAt"]=change["known"]if change else None
        assert not change or change["known"]>=s["known"]
    assert not linked
    return items


def references(g,e):
    def who(r,key,target=None):
        assert {r["offTeamId"],r["defTeamId"]}=={g["home_team"]["id"],g["away_team"]["id"]}
        side="A" if r["offTeamId"]==g["home_team"]["id"]else "B"
        assert r[key] and (not target or r[target])
        return dict(ref=r["id"],scene=r["period"],side=side,id=str(r[key]),to=str(r[target])if target else None)
    refs=defaultdict(list)
    for r in e["picks"]:
        assert (r["bhrDefType"]=="switch")== (r["scrDefType"]=="switch")
        assert r["frame"]*40==r["wallClock"]
        q=dict(who(r,"ballhandlerId","screenerId"),t=r["frame"],direct=r["direct"],
               handoff=r["handoffPick"],position=r["locationType"],onDef=r["bhrDefType"],
               bigDef=r["scrDefType"],switch=r["bhrDefType"]=="switch",
               onGuard=str(r["ballhandlerDefId"]),bigGuard=str(r["screenerDefId"]),
               gameClock=r["gameClock"])
        refs["screen"].append(q)
        if q["switch"]:
            refs["switch"].append(q)
    for r in e["passes"]:
        if r["complete"] is not True or not r["passerId"]or not r["receiverId"]:
            continue
        if r["passerId"]==r["receiverId"]or r["endFrame"]is None:
            continue
        assert r["startFrame"]*40==r["startWallClock"]and r["endFrame"]*40==r["endWallClock"]
        inbound="start" if r["inbounds"]is True else "normal"if r["inbounds"]is False else "unknown"
        refs["pass"].append(dict(who(r,"passerId","receiverId"),t=r["startFrame"],received=r["endFrame"],inbound=inbound))
    for r in e["drives"]:
        x,y=r["endLoc"]
        inside=14+x*FT<=5.8 and abs(y*FT)<=2.45
        assert r["startFrame"]*40==r["startWallClock"]and r["endFrame"]*40==r["endWallClock"]
        refs["drive"].append(dict(who(r,"ballhandlerId"),t=r["startFrame"],end=r["endFrame"],paintEnd=inside))
    for rows in refs.values():
        assert len({r["ref"]for r in rows})==len(rows)
    return refs


def locate(pred,refs,what,tol):
    def weight(a,b):
        if what=="pass":
            x,y=abs(a["t"]-b["t"]),abs(a["received"]-b["received"])
            return x+y if max(x,y)<=tol else math.inf
        if what=="screen":
            L,t,R=a["t"],b["t"],a["known"]
        elif what=="known":
            L,t,R=a["known"],b["t"],a["known"]
        elif what=="drive":
            L,t,R=b["t"],a["known"],b["end"]
        else:
            raise ValueError(what)
        gap=max(L-t,t-R,0)
        # Integer ticks make the tiny midpoint tie-breaker safe on this data.
        return gap+1e-9*abs(L+R-2*t)if gap<=tol else math.inf
    return grouped(pred,refs,FIELDS,weight)


def compare(raw,refs,tol):
    links={key:locate(raw[key],refs[key],key,tol)for key in ("screen","pass","drive")}
    table={key:rate(raw[key],refs[key],matches)for key,matches in links.items()}
    candidates=[(raw["screen"][i],refs["screen"][j]) for i,j in links["screen"]]
    matched=binary((u["switch"],v["switch"])for u,v in candidates)
    table["conditional"]=matched
    table["switch"]=rates(matched["tp"],len(raw["switch"]),len(refs["switch"]))
    table["atConfirmation"]=rate(raw["screen"],refs["screen"],locate(raw["screen"],refs["screen"],"known",tol))
    return table,links


def details(refs,raw,links):
    strata=[]
    for key,dimensions in FIELDS_BY.items():
        matched={j for i,j in links[key]}
        for d in dimensions:
            levels=sorted({v[d]for v in refs[key]},key=str)
            for val in levels:
                ids={i for i,r in enumerate(refs[key])if r[d]==val}
                strata.append(dict(kind=key,by=d,value=val,ref=len(ids),tp=len(ids&matched)))
    connections={}
    for kind,items in links.items():
        connections[kind]=[dict(raw[kind][i],ref=refs[kind][j]["ref"])for i,j in items]
    return strata,connections


def interiors(rows,t):
    owner=np.zeros(len(t),dtype=np.int64)
    n=np.zeros(len(t),np.int64)
    missing=Counter()
    for r in rows:
        a,b=r["startFrame"]+5,r["endFrame"]-5
        if a>b:
            continue
        left=t[:,0].searchsorted(a)
        right=t[:,0].searchsorted(b,side="right")
        assert np.all(t[left:right,1]==r["period"])
        if right-left!=b-a+1:
            gap=set(range(a,b+1)).difference(t[left:right,0].astype(int))
            missing.update((r["period"],j)for j in gap)
        n[left:right]+=1
        owner[left:right]=r["playerId"]
    assert all(x==1 for x in missing.values())
    return n,owner,[j for period,j in missing]


def touch_metrics(t,b,count,owner,missing,y,z,cell):
    selected=replay_grid(t,CELLS[cell][0])
    use=(count==1)&selected
    assert np.all(y[~selected]==0)and np.all(z[~selected]==0)
    assert np.all((y==0)|(y==z))
    def measure(s):
        return dict(asked=int(np.count_nonzero(use&(s>0))),same=int(np.count_nonzero(use&(s==owner))))
    lost=sum(CELLS[cell][0]==HZ or j%5 in (0,3)for j in missing)
    return dict(ref=int(use.sum())+lost,noRow=lost,overlap=int(np.count_nonzero((count>1)&selected)),
                tracked=int(np.count_nonzero(use&(b[:,3]>=0))),**measure(y),
                near=measure(z)["asked"],nearSame=measure(z)["same"])


def geometry(g,rows,t,p,signs):
    # A diagnostic only. No locations from the picks table enter matching.
    counts=Counter()
    for q in rows:
        i=int(t[:,0].searchsorted(q["frame"]))
        assert t[i,0]==q["frame"]and t[i,1]==q["period"]
        x,y=p[i][p[i,:,0]==q["screenerId"]][0][1:3]
        a,b=q["location"]
        sign=-signs[str(q["period"])]*(1 if q["offTeamId"]==g["home_team"]["id"]else -1)
        dx=x-sign*a
        usual=math.hypot(dx,y-sign*b)*FT
        flipped=math.hypot(dx,y+b)*FT
        counts["picks"]+=1
        counts["rotate"]+=int(usual<=.2)
        counts["invert"]+=int(flipped<=.2)
    return dict(counts)


def score(k,g,version):
    q=load(Q/f"{k}.json")
    e=events(k)
    refs=references(g,e)
    assert file_hash(TRACK/f"{k}.npz")==q["digest"]
    with np.load(TRACK/f"{k}.npz")as match:
        t,b=match["t"],match["b"]
        geo=geometry(g,e["picks"],t,match["p"],q["orient"])
    count,owner,missing=interiors(e["touches"],t)
    cells={}
    for cell in CELLS:
        src=PRED/cell/f"{k}.json"
        aux=src.with_suffix(".npz")
        data=load(src)
        assert data["source"]==q["digest"]and data["sides"]==q["orient"]and data["controlHash"]==file_hash(aux)
        with np.load(aux)as ids:
            touches=touch_metrics(t,b,count,owner,missing,ids["control"],ids["contact"],cell)
        raw=predictions(data["events"])
        tables={}
        for test,tol in TRIALS.items():
            table,links=compare(raw,refs,tol)
            tables[test]=table
            if test=="base":
                splits,maps=details(refs,raw,links)
        cells[cell]=dict(sampling=data["stats"],touches=touches,counts=data["types"],
                         score=tables,groups=splits,linked=maps)
    return dict(game=k,version=version,geometry=geo,cells=cells,
                refs={key:refs[key]for key in ("screen","pass","drive")})


def run(limit=None):
    version=guard("acb-score",[HERE/"score_acb.py",HERE/"matchers.py",HERE/"ACB.md"])
    for k,g in list(fixtures().items())[:limit]:
        r=score(k,g,version)
        save(OUT/TAG/f"{k}.json",r)
        print(k,{key:v["tp"]for key,v in r["cells"]["full25"]["score"]["base"].items()},flush=True)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--limit",type=int)
    args=ap.parse_args()
    run(args.limit)
