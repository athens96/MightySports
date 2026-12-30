"""Aggregate exact per-appearance, independent-window and future-match comparisons."""
from __future__ import annotations

from collections import Counter, defaultdict
from itertools import product
from statistics import mean, median
import numpy as np
from scipy.stats import rankdata

from common import OUT, HERE, save, load, file_hash, guard, ratio
import player_table as book
from player_half import require

TAG="player-recap"
RESULT=OUT/TAG/"summary.json"
FEATURES=("flank","pace","passes","received","runs")
INPUTS=("seen","whole")
SEASON={"passes":"passes","pace":"physics","runs":"runs"}
RATES=("10","5")
MINUTES=60
CUTS=(0,.25,.50,.75)
ROLES=("cb","fb","mid","wing","cf")
SLICES=("active","field","starters","brief","keeper",*ROLES)


def field(row):
    return row["role"]!="gk" and row["minutes"]>MINUTES


def contains(item,group):
    if group=="active":
        return True
    elif group=="field":
        return field(item)
    elif group=="keeper":
        return item["role"]=="gk"
    elif group=="starters":
        return item["minutes"]>MINUTES
    elif group=="brief":
        return item["minutes"]<=MINUTES
    return field(item) and item["role"]==group


def average(values):
    return round(float(mean(values)),6) if values else None


def middle(values):
    return round(float(median(values)),6) if values else None


def by(players,hz,target):
    return [q["series"][hz][target] for q in players]


def metric(item,hz,name,mode="truth"):
    raw=item["series"][hz]
    if name=="pace" or name=="flank":
        return raw["whole" if mode=="truth" else mode][name]
    if name=="runs" and mode!="truth":
        return None
    counter=item["reference"] if mode=="truth" else raw[mode]
    return book.units(counter[name],item["tip"],30)


def lane_counts(samples):
    both=[(a,b) for a,b in samples if a["lead"] is not None and b["lead"] is not None]
    rates=[(a["flank"],b["flank"])for a,b in samples if a["flank"] is not None and b["flank"] is not None]
    ranked=[(a,b) for a,b in both if a["gap"]>=.10]
    return dict(opportunities=len(samples),known=len(both),same=sum(a["lead"]==b["lead"] for a,b in both),
                decisive=len(ranked),exact=sum(a["lead"]==b["lead"] for a,b in ranked),
                fractions=len(rates),sideMAE=average([abs(x-y) for x,y in rates]),
                sideShift=average([y-x for x,y in rates]))


def totals(players,hz):
    whole=by(players,hz,"whole")
    seen=by(players,hz,"seen")
    both=list(zip(whole,seen,strict=True))
    extra=Counter()
    for lock,group in (("whole",whole),("seen",seen)):
        extra[lock+"Known"]=sum(q["distance"] is not None for q in group)
        for k in ("distance","points","tracked","under","visible","passes","received","short","held","marked"):
            extra[lock+"_"+k]=round(sum(q[k] or 0 for q in group),4)
        for metric in ("passes","received"):
            differences=[s[metric]-p["reference"][metric] for s,p in zip(group,players,strict=True)]
            extra[lock+"_"+metric+"Abs"]=sum(map(abs,differences))
            extra[lock+"_"+metric+"Equal"]=differences.count(0)
    delta=[b["pace"]-a["pace"]for a,b in both if a["pace"] is not None and b["pace"] is not None]
    return dict(rows=len(players),ids=len({r["person"] for r in players}),
            fixtures=len({p["match"] for p in players}),
            minutes=round(sum(q["minutes"] for q in players),2),
            roster=sum(q["series"][hz]["roster"]for q in players),
            completed=sum(q["reference"]["passes"]for q in players),
            received=sum(q["reference"]["received"]for q in players),
            runs=sum(q["reference"]["runs"]for q in players),
            paceN=len(delta),higher=sum(d>0 for d in delta),paceMedian=middle(delta),
            paceMAE=average([abs(d)for d in delta]),**lane_counts(both),**extra)


def sliced(players,hz):
    groups=[dict(hz=hz,group=g,**totals([p for p in players if contains(p,g)],hz))for g in SLICES]
    require(sum(q["rows"]for q in groups if q["group"] in ROLES)==groups[1]["rows"],"field roles")
    return groups


def window_summary(players,hz):
    result=[]
    for label in ("field","keeper","brief",*ROLES):
        rows=[r for p in players if contains(p,label) for r in p["series"][hz]["windows"]]
        sessions=[r for r in rows if r["roster"]>=int(hz)*240]
        eligible=[r for r in sessions if r["whole"]["visible"]>=int(hz)*120]
        for gate in CUTS:
            possible=[r for r in eligible if r["seen"]["visible"]>=gate*r["roster"]]
            comp=lane_counts([(r["whole"],r["seen"])for r in possible])
            result.append(dict(group=label,hz=hz,gate=gate,slots=len(rows),long=len(sessions),
                        eligible=len(eligible),**comp))
    return result


def rho(x,y):
    if len(x)<3 or len(set(x))<2 or len(set(y))<2:
        return None
    return round(float(np.corrcoef(rankdata(x),rankdata(y))[0,1]),6)


def correlation(values):
    if not values:
        return dict(n=0,abs=None,bias=None,rho=None,centred=None)
    roles=defaultdict(list)
    for role,a,b in values:
        roles[role].append((a,b))
    x=[a for _,a,b in values]
    y=[b for _,a,b in values]
    sx=[]
    sy=[]
    for group in roles.values():
        if len(group)<2:
            continue
        p,q=map(mean,zip(*group,strict=True))
        sx.extend(a-p for a,b in group)
        sy.extend(b-q for a,b in group)
    return dict(n=len(values),abs=average([abs(a-b)for _,a,b in values]),bias=average([b-a for _,a,b in values]),
                rho=rho(x,y),centred=rho(sx,sy))


def channel(key,forecast=False):
    if key=="runs":
        return ("truth",)
    if key in ("passes","received"):
        return (*INPUTS,"truth")
    return INPUTS


def season(players,hz):
    out=[]
    analysis=[p for p in players if field(p)]
    ids={q["identity"]for q in analysis}
    for feature,source in SEASON.items():
        keys=channel(feature)
        for minimum in (1,5):
            notes={}
            grouped=defaultdict(list)
            roles={}
            per=Counter()
            for p in analysis:
                i=p["identity"]
                raw=p["season"].get(source)
                values=[metric(p,hz,feature,a)for a in keys]
                if i not in notes:
                    notes[i]=raw
                require(notes[i]==raw,"different aggregate in same profile")
                if not raw or raw["included"]<minimum or raw["value"] is None or None in values:
                    continue
                grouped[i].append(values)
                roles[i]=p["role"]
                per[i]+=1
            for index,key in enumerate(keys):
                comparisons=[(roles[i],notes[i]["value"],mean(v[index] for v in batch))for i,batch in grouped.items()]
                out.append(dict(hz=hz,metric=feature,mode=key,minimum=minimum,source=len(ids),
                    linked=sum(r is not None for r in notes.values()),games=per.total(),**correlation(comparisons)))
    return out


def prospective(players,hz):
    """All variants predict the same next-game entries, using earlier dates only."""
    scan=sorted([p for p in players if field(p)],key=lambda p:(p["date"],p["match"],p["track"]))
    comparisons=[]
    for name in FEATURES:
        history=[]
        channels=channel(name)
        for p in scan:
            actual=metric(p,hz,name)
            if actual is None:
                continue
            pool=[r for r in history if r["date"]<p["date"] and r["role"]==p["role"]]
            reference=[q for q in pool if q["person"]!=p["person"]]
            recent=[q for q in pool if q["identity"]==p["identity"]]
            if len(reference)>=5 and recent:
                results={}
                for mode in channels:
                    past=[metric(q,hz,name,mode) for q in recent]
                    if any(z is None for z in past):
                        break
                    results[mode+"_last"]=past[-1]
                    results[mode+"_mean"]=average(past)
                else:
                    require(recent[-1]["date"]<p["date"],"same-day read")
                    pop=[metric(r,hz,name)for r in reference]
                    item=dict(hz=hz,metric=name,key=p["match"],date=p["date"],role=p["role"],track=p["track"],
                        unit=p["identity"],prior=recent[-1]["match"],until=recent[-1]["date"],previous=len(recent),
                        peers=len(reference),other=len({r["person"]for r in reference}),observed=actual,
                        peer=average(pop),**results)
                    comparisons.append(item)
            history.append(p)
    return comparisons


def paired_bootstrap(errors,ref,draws):
    if len(errors)<2:
        return None
    gi,indices,weights=draws
    if len(gi)<2:
        return None
    changes=np.asarray(errors)-np.asarray(ref)
    by=np.bincount(indices,weights=changes)
    comparisons=(weights@by)/(weights@np.bincount(indices))
    return [round(float(v),6) for v in np.quantile(comparisons,[.025,.975])]


def forecasts(data):
    scores=[]
    rng=np.random.default_rng(463806)
    for hz,k in product(RATES,FEATURES):
        batch=[r for r in data if r["hz"]==hz and r["metric"]==k]
        if not batch:
            continue
        methods=["peer"]+[a+"_"+b for a,b in product(channel(k),("last","mean"))]
        keys,ix=np.unique([r["key"] for r in batch],return_inverse=True)
        ticks=rng.integers(0,len(keys),size=(10_000,len(keys)))
        weights=np.stack([(ticks==i).sum(axis=1) for i in range(len(keys))],axis=1)
        draws=keys,ix,weights
        for approach in methods:
            errors=[abs(r["observed"]-r[approach])for r in batch]
            baseline=[abs(r["observed"]-r["peer"])for r in batch]
            difference=[a-b for a,b in zip(errors,baseline,strict=True)]
            scores.append(dict(hz=hz,metric=k,method=approach,n=len(batch),matches=len(keys),
              profiles=len({r["unit"]for r in batch}),mae=average(errors),median=middle(errors),
              better=sum(v<0 for v in difference),same=difference.count(0),worse=sum(v>0 for v in difference),
              delta=average(difference),confidence=paired_bootstrap(errors,baseline,draws)))
    return scores


def process(raw):
    players=[r for g in raw["games"]for r in g["rows"]]
    require(len(players)==623 and sum(field(r)for r in players)==377,"all appearances")
    groups=[]
    future=[]
    intervals=[]
    peer=[]
    for hz in RATES:
        groups.extend(sliced(players,hz))
        intervals.extend(window_summary(players,hz))
        peer.extend(season(players,hz))
        future.extend(prospective(players,hz))
    return dict(main=groups,window=intervals,profiles=peer,dates=future,forecast=forecasts(future))


def version():
    return dict(check=guard(TAG,[HERE/"PLAYER_REVIEW.md",HERE/"player_score.py"]),
                index=book.version(),table=file_hash(book.FILE))


def read():
    data=load(RESULT)
    require(data["version"]==version(),"different player experiment")
    return data["result"]


if __name__=="__main__":
    result=process(book.read())
    save(RESULT,dict(version=version(),result=result))
    for v in result["forecast"]:
        if v["hz"]=="10":
            print(v["metric"],v["method"],v["n"],v["mae"],v["delta"],v["confidence"])

