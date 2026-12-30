"""Keep each club pair held out when aggregating strategy onset alerts."""
from __future__ import annotations

from collections import Counter
import numpy as np

import attack_score as s
import attack_models as m
import attack_features as f
from common import summarize

TAG=s.TAG
TASKS=m.KINDS
ARMS=f.ARMS
RULES=s.POLICIES
ORIGINAL=s.APP
SHIFTS=("native","first","long","ball","filled")
PASS=("tp","pred","ref")
REPEATS=10_000


def compare(baseline,candidate,draws):
    x,y=(np.array([[r[k]for k in PASS]for r in group]) for group in (baseline,candidate))
    if not np.array_equal(x[:,2],y[:,2]):
        raise ValueError("different phase counts")
    former,current=(z[draws].sum(axis=1)for z in (x,y))
    def evaluate(q):
        tp,calls,refs=q.T
        return (tp/np.maximum(calls,1),tp/np.maximum(refs,1),2*tp/np.maximum(calls+refs,1))
    bounds={}
    for i,(name,a,b)in enumerate(zip(("precision","recall","f1"),evaluate(former),evaluate(current),strict=True)):
        if i==0:
            selected=(former[:,1]>0)&(current[:,1]>0)
        elif i==1:
            selected=(former[:,2]>0)&(current[:,2]>0)
        else:
            selected=(former[:,1]+former[:,2]>0)&(current[:,1]+current[:,2]>0)
        diff=(b-a)[selected]
        bounds[name]=dict(n=len(diff),interval=np.quantile(diff,[.025,.975]).round(7).tolist()if len(diff)else None)
    return dict(more=int((x[:,0]<y[:,0]).sum()),less=int((x[:,0]>y[:,0]).sum()),delta=bounds)


def join(source):
    groups=Counter()
    for data in source:
        groups.update(data)
    return dict(groups)


def stats(log,clock):
    summary=summarize(log)
    return dict(**summary,per90=round(27000*summary["fp"]/clock,4),active=sum(r["pred"]>0 for r in log),
                paired=sum(r["tp"]>0 for r in log))


def fields(raw,policy,clock,parts):
    counts=[v["policies"][policy]for v in raw]
    row=[q["scores"]["inside"]for q in counts]
    candidates=[e for q in counts for e in q["events"]]
    cases=[c for q in counts for c in q["cases"]]
    strata=join([c["unmatched"]for c in counts])
    moments=[c[4]*.1 for c in cases if c[4] is not None]
    half=round(float(np.median(moments)),3) if moments else None
    p90=round(float(np.quantile(moments,.9)),3)if moments else None
    summary=stats(row,clock)
    if len(moments)!=summary["tp"] or sum(strata.values())!=summary["fp"] or len(candidates)!=summary["pred"]:
        raise ValueError("incorrect event counts")
    entries={}
    for label in sorted(set(c[-1]for c in cases)):
        subset=[c for c in cases if c[-1]==label]
        entries[label]=dict(n=len(subset),found=sum(c[4] is not None for c in subset))
    wrong=Counter(r[6] for r in candidates if r[4]=="own")
    if sum(wrong.values())!=strata["own"]:
        raise ValueError("wrong activity attribution")
    scores={tag:sum(p["scores"][tag]["tp"]for p in counts)for tag in s.CONTROL}
    if scores["inside"]!=summary["tp"]:
        raise ValueError("invalid control")
    games=[]
    selected=[]
    for d,e,q in zip(raw,counts,row,strict=True):
        cutoff=e["cut"]
        if cutoff is not None:
            selected.append(cutoff)
        calib=e["calibration"]
        if policy=="selective"and cutoff is not None and (2*calib[0]<calib[1]or calib[1]<4):
            raise ValueError("unsupported alarm threshold")
        games.append(dict(key=d["key"],cut=cutoff,calibration=e["calibration"],fit=len(d["training"]),**q))
    if len(cases)!=parts or len(games)!=20:
        raise ValueError("missing held-out case")
    return dict(**summary,median=half,p90=p90,groups=entries,wrong=dict(wrong),categories=strata,
                scores=scores,games=games,cutRange=[min(selected),max(selected)]if selected else None,
                inactive=sum(e["cut"]is None for e in counts),checks=sum(e["prefix"]for e in counts),
                sampled=sum(c[1] for c in cases),valid=sum(c[2]for c in cases),twice=sum(c[3]for c in cases))


def ordered(arm,kind):
    version=s.version()
    schedules=m.folds()
    cases=[s.checked(key,arm,kind,g,version) for g in schedules for key in g["test"]]
    if sorted(v["key"]for v in cases)!=sorted(f.keys()):
        raise ValueError("unexpected experiment")
    return sorted(cases,key=lambda v:v["key"])


def differences(arms,rule,other,draws):
    focus=arms["context"]
    right=[v["policies"][rule]["scores"]["inside"] for v in focus]
    identifiers=[(d["key"],c[0])for d in focus for c in d["policies"][rule]["cases"]]
    hits={(d["key"],c[0])for d in focus for c in d["policies"][rule]["cases"] if c[4] is not None}
    if other in ORIGINAL:
        left=[v["app"][other]["scores"]["inside"] for v in focus]
        before={(v["key"],n)for v in focus for n in v["app"][other]["hits"]}
    else:
        side=arms[other]
        if [(v["key"],c[0]) for v in side for c in v["policies"][rule]["cases"]]!=identifiers:
            raise ValueError("phase order changed")
        left=[v["policies"][rule]["scores"]["inside"] for v in side]
        before={(v["key"],c[0]) for v in side for c in v["policies"][rule]["cases"]if c[4] is not None}
    if not (len(before)==sum(y["tp"]for y in left) and len(hits)==sum(y["tp"]for y in right)
            and hits|before<=set(identifiers) and len(set(identifiers))==len(identifiers)):
        raise ValueError("phase pairing")
    return dict(**compare(left,right,draws),same=len(before&hits),gained=len(hits-before),
                lost=len(before-hits),neither=len(identifiers)-len(before|hits))


def collect():
    features=f.version()
    votes=m.version()
    rows={v:[f.read(k,v,features)for k in f.keys()]for v in f.VIEWS}
    count=sum(d["points"]for d in rows["seen"])
    actual=sum(d["frames"]for d in rows["seen"])
    if actual!=1182244 or count!=591139:
        raise ValueError("expected original coordinate clocks")
    info=rows["seen"][0]["header"]
    if any(v["header"]!=info for dataset in rows.values()for v in dataset):
        raise ValueError("incompatible input fields")
    probes=sum(v["checks"]for group in rows.values()for v in group)
    vote_probes=0
    schedules=m.folds()
    draws=np.random.default_rng(684403).integers(0,20,size=(REPEATS,20))
    matches={}
    for kind,total in zip(TASKS,(296,677),strict=True):
        raw={arm:ordered(arm,kind)for arm in ARMS}
        originals={}
        for name in ORIGINAL:
            originals[name]=stats([v["app"][name]["scores"]["inside"]for v in raw["context"]],count)
        banks={}
        for arm in ARMS:
            for fold in schedules:
                q=m.read(arm,kind,fold,votes)
                vote_probes+=sum(q["fit"]["probes"].values())
            sample=raw[arm]
            if not all(v["app"]==r["app"]and v["clock"]==r["clock"] for v,r in zip(sample,raw["context"],strict=True)):
                raise ValueError("legacy comparison changed")
            active=sum(d["ready"]for d in sample)
            if sum(d["clock"]for d in sample)!=count or active!=sum(v["ready"]for v in rows[m.view(arm)]):
                raise ValueError("baseline mismatch")
            output={rule:fields(sample,rule,count,total)for rule in RULES}
            banks[arm]=dict(ready=active,results=output)
        comparison={rule:{k:differences(raw,rule,k,draws)for k in SHIFTS}for rule in RULES}
        matches[kind]=dict(app=originals,arms=banks,paired=comparison)
    return dict(clock=count,inputs=actual,hours=round(count/18000,6),folds=len(schedules),probes=probes,
             voteChecks=vote_probes,columns=len(info["names"]),ball=info["ballCount"],models=len(schedules)*len(ARMS)*len(TASKS),
             fit=[min(len(g["fit"]) for g in schedules),max(len(g["fit"])for g in schedules)],tasks=matches)


def matches_csv():
    for kind in TASKS:
        for arm in ARMS:
            for row in ordered(arm,kind):
                for rule,entry in row["policies"].items():
                    stats=entry["scores"]["inside"]
                    valid=entry["calibration"]
                    yield dict(task=kind,model=arm,setting=rule,test=row["key"],same_teams=" ".join(map(str,row["teams"])),
                        training=" ".join(row["training"]),calibration=" ".join(row["validation"]),
                        not_used=" ".join(row["excluded"]),clock=row["clock"],usable=row["ready"],
                        train_positive=sum(c[1]for c in row["counts"].values()),train_negative=sum(c[2]for c in row["counts"].values()),
                        cut=entry["cut"],calibration_matches=valid[0],calibration_alerts=valid[1],calibration_refs=valid[2],
                        **stats,**entry["unmatched"],**{k:entry["scores"][k]["tp"]for k in s.CONTROL if k!="inside"})


def summaries_csv(data):
    for kind,v in data["tasks"].items():
        for rule in RULES:
            for name,match in v["paired"][rule].items():
                opponent=v["app"][name] if name in ORIGINAL else v["arms"][name]["results"][rule]
                current=v["arms"]["context"]["results"][rule]
                fields={}
                for ratio_name,r in match["delta"].items():
                    fields[ratio_name+"_draws"]=r["n"]
                    low,high=r["interval"]or [None,None]
                    fields[ratio_name+"_low"]=low
                    fields[ratio_name+"_high"]=high
                measure=lambda d,prefix:{prefix+k:d[k]for k in ("tp","pred","ref","precision","recall","f1","per90")}
                yield dict(kind=kind,policy=rule,reference=name,**measure(opponent,"baseline_"),**measure(current,"context_"),
                         **{k:m for k,m in match.items()if k!="delta"},**fields)


if __name__=="__main__":
    data=collect()
    for k,v in data["tasks"].items():
        for name,arms in v["arms"].items():
            for spec,x in arms["results"].items():
                print(k,name,spec,*(x[key]for key in ("tp","pred","ref","f1","per90","median")))
    print("exports",len(list(matches_csv())),len(list(summaries_csv(data))))

