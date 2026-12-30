"""Camera coverage, phase-specific baselines, and paired distance errors in metres."""
from __future__ import annotations

from collections import defaultdict
import numpy as np

from common import ratio
from fifa_extract import require
from fifa_events import STATES, VALUE, BANDS
from fifa_models import MINIMUM
import fifa_metrics as metrics

ARMS=(*BANDS.keys(),"median","bias","adjusted")
THRESHOLDS={"width":36,"length":30}
CUTS=("all","0","1","2","same","new")
COMPARE=(("adjusted","main"),("adjusted","median"),("adjusted","bias"),("bias","main"),
         ("full","main"),("full","eight"),("nine","eight"),("eight","thin"))


def distance_rows(rows):
    records=[]
    for q in rows:
        review={}
        for side in STATES:
            cases=[]
            for area in range(3):
                book=q["report"][side][area]
                samples=q["observed"]["distances"][side][area]
                test=q["predicted"]["geometry"][side][area]
                volume={key:obs["samples"]for key,obs in samples.items()}
                counts=dict(tag=q["country"],id=q["id"],game=q["game"],year=q["year"],role=side,
                            zone=area,overlap=q["overlap"],samples=volume["main"])
                if not book:
                    cases.append(dict(n=volume, gaps=None))
                    continue
                readings={}
                for prop in VALUE:
                    row=test[prop]
                    require(set(row)==set(ARMS),"distance outputs")
                    for band in BANDS:
                        require((row[band]is None)==(volume[band]<MINIMUM),"visibility cutoff")
                    require(row["median"]is not None,"available regional median")
                    readings[prop]=dict(reference=book[prop],**{k:metrics.show(v)for k,v in row.items()})
                    records.append(dict(**counts,property=prop,volume=volume,truth=book[prop],arms=row))
                cases.append(dict(n=volume,gaps=readings))
            review[side]=cases
        q["match"]["zones"]=review
    return records


def subset(r,tag):
    if tag=="all":return True
    if tag in ("same","new"):return r["overlap"]==(tag=="same")
    return str(r["zone"])==tag


def choose(rows,method):
    data=[]
    for r in rows:
        x=r["arms"][method]
        data.append(dict(game=r["game"],truth=r["truth"],value=x,
                         error=x-r["truth"] if x is not None else None))
    return data


def compare_gate(truth,measurement,field):
    if field=="height":return None
    if field=="width":return (truth>=36)==(measurement>=36)
    return (truth<=30)==(measurement<=30)


def rate(rows,arm,prop,tag):
    data=choose(rows,arm)
    valid=[r for r in data if r["value"]is not None]
    errors=[q["error"]for q in valid]
    y=[r["truth"]for r in valid]
    close=sum(abs(v)<=3 for v in errors)
    binary=[compare_gate(r["truth"],r["value"],prop)for r in valid] if prop in THRESHOLDS else []
    yes=sum(v>=36 if prop=="width" else v<=30 for v in y) if prop in THRESHOLDS else None
    predicted=sum(r["value"]>=36 if prop=="width"else r["value"]<=30 for r in valid)if binary else None
    loss=metrics.average([(q["game"],abs(q["error"])) for q in valid], tag=="all")
    result=dict(n=len(valid),ref=len(rows),hit=close,coverage=ratio(len(valid),len(rows)),
                mae=loss["mean"],interval=loss.get("interval"),bias=metrics.show(metrics.mean(errors)),
                p90=metrics.show(np.quantile(np.abs(errors),.9))if errors else None,
                same=sum(binary) if binary else None,yes=yes,predicted=predicted,
                corr=metrics.association(y,[r["value"] for r in valid]))
    if tag.isnumeric():
        result["order"]=metrics.order(data)
    return result


def paired(data,right,left,bootstrap=False):
    observations=[]
    right_err=[]
    left_err=[]
    truth=[]
    for r in data:
        a=r["arms"][right]
        b=r["arms"][left]
        if a is None or b is None:continue
        f=abs(a-r["truth"])
        g=abs(b-r["truth"])
        observations.append((r["game"],f-g))
        right_err.append(f)
        left_err.append(g)
        truth.append(r["truth"])
    d=metrics.average(observations,bootstrap)
    d.update(method=right,base=left,newMAE=metrics.show(metrics.mean(right_err)),
             oldMAE=metrics.show(metrics.mean(left_err)),
             gain=sum(q<0 for _,q in observations),loss=sum(q>0 for _,q in observations),
             newHit=sum(v<=3 for v in right_err),oldHit=sum(v<=3 for v in left_err))
    return d


def score(rows):
    full=distance_rows(rows)
    result={k:{}for k in STATES}
    files=[]
    contrast=[]
    for role in STATES:
        for prop in VALUE:
            selected=[q for q in full if q["role"]==role and q["property"]==prop]
            scopes={}
            for tag in CUTS:
                use=[r for r in selected if subset(r,tag)]
                info=dict(year=rows[0]["year"],role=role,quantity=prop,scope=tag)
                by_method={arm:rate(use,arm,prop,tag)for arm in ARMS}
                for method,s in by_method.items():
                    order=s.get("order",{})
                    ci=s.get("interval")or [None,None]
                    files.append(dict(**info,method=method,**{k:v for k,v in s.items()if k not in ("interval","order")},
                                      maeLow=ci[0],maeHigh=ci[1],**{"pair_"+k:v for k,v in order.items()}))
                diffs={}
                for a,b in COMPARE:
                    pair=paired(use,a,b,tag=="all")
                    diffs[a+"-"+b]=pair
                    ci=pair.get("interval")or [None,None]
                    contrast.append(dict(**info,**{k:v for k,v in pair.items()if k!="interval"},
                                         deltaLow=ci[0],deltaHigh=ci[1]))
                scopes[tag]=dict(ref=len(use),values=by_method,pairs=diffs)
            known=scopes["all"]["ref"]
            for tags in (("0","1","2"),("same","new")):
                require(known==sum(scopes[k]["ref"] for k in tags),"distance partition")
                for a in ARMS:
                    s=scopes["all"]["values"][a]
                    for value in ("hit","n"):
                        require(s[value]==sum(scopes[k]["values"][a][value]for k in tags),"distance sums")
            result[role][prop]=scopes
    return result,files,contrast

