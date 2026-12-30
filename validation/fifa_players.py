"""Person-game values, team ranking ties, and match-cluster uncertainty."""
from __future__ import annotations

from common import ratio
from fifa_extract import require
import fifa_metrics as metrics
import fifa_models as calibrate

KINDS={
    "line":("frequency","forward","events","picture","group","beyond"),
    "switch":("switch","across","groundSwitch"),
    "pressures":("pressure",),
    "direct":("pressure",),
    "offers":("target","receive"),
    "served":("target","receive"),
}
PRIMARY={"line":"picture","switch":"across","pressures":"pressure","direct":"pressure",
         "offers":"target","served":"receive"}


def relevant(players,target):
    return [p for p in players if target=="line" or target in p[0]]


def comparison(players,target,method):
    truth=[calibrate.target(p) if target=="line" else p[target] for p,_,_ in players]
    values=[forecast[method] if method in forecast else obs[method] for _,obs,forecast in players]
    require(len(truth)==len(values) and len(truth)>=3, "per-team rank population")
    return truth,values


def leaders(shirts,values,k=3):
    """For review include the entire tie group at the cutoff, in shirt order."""
    if not max(values):return []
    cutoff=sorted(values,reverse=True)[k-1]
    return [[s for s,v in sorted(zip(shirts,values))if v==n]for n in
            sorted({z for z in values if z>=cutoff and z>0},reverse=True)]


def summary(data,kind,method,primary):
    gap=[]
    delta=[]
    top1=[]
    top3=[]
    first_change=[]
    third_change=[]
    corr=[]
    flat=[]
    truth=[]
    tally=[]
    for r in data:
        by_person=relevant(r["players"],kind)
        t,a=comparison(by_person,kind,method)
        _,p=comparison(by_person,kind,primary)
        shirts=[q["shirt"]for q,_,_ in by_person]
        n=r["game"]
        loss=[abs(v-b)for v,b in zip(a,t,strict=True)]
        main=[abs(v-b)for v,b in zip(p,t,strict=True)]
        gap.extend((n,e) for e in loss)
        delta.extend((n,z-v)for z,v in zip(main,loss,strict=True))
        truth.extend(t)
        flat.extend(a)
        s=metrics.association(t,a)
        one,three=(metrics.ranking(t,a,i)for i in (1,3))
        corr.append((n,s))
        top1.append((n,one))
        top3.append((n,three))
        first_change.append((n,None if one is None else metrics.ranking(t,p,1)-one))
        third_change.append((n,None if three is None else metrics.ranking(t,p,3)-three))
        record=dict(n=len(shirts),mae=metrics.show(metrics.mean(loss)),
                    best=metrics.show(one),three=metrics.show(three),rho=s)
        tally.append(dict(year=r["year"],game=n,team=r["country"],kind=kind,method=method,
                          active=len(r["players"]),ref=sum(t),estimate=metrics.show(sum(a)),**record))
        if kind=="line":
            choices=r["match"].setdefault("ranks",{})
            choices[method]=dict(**record,shirts=leaders(shirts,a))
            if method==primary:
                choices["ref"]=dict(shirts=leaders(shirts,t))
    diff=metrics.average(delta,True)
    return dict(people=len(flat),ref=sum(truth),value=metrics.show(sum(flat)),
                mae=metrics.average(gap,True),rho=metrics.average(corr,True),
                one=metrics.average(top1,True),three=metrics.average(top3,True),
                meanDelta=diff,firstDelta=metrics.average(first_change,True),
                threeDelta=metrics.average(third_change,True)),tally


def score(records):
    stats={}
    teams=[]
    season=[]
    for kind,methods in KINDS.items():
        result={}
        for method in methods:
            r,team=summary(records,kind,method,PRIMARY[kind])
            teams.extend(team)
            result[method]=r
            cols=dict(year=records[0]["year"],kind=kind,method=method,comparison=PRIMARY[kind])
            for k,v in r.items():
                if isinstance(v,dict):
                    lo,hi=v["interval"]or [None,None]
                    cols.update({k:v["mean"],k+"N":v["n"],k+"Games":v["games"],k+"Low":lo,
                                 k+"High":hi,k+"Draws":v["draws"]})
                else:
                    cols[k]=v
            season.append(cols)
        require(len({r["people"]for r in result.values()})==1,"changing player list")
        stats[kind]=dict(primary=PRIMARY[kind],methods=result)
    return stats,season,teams

