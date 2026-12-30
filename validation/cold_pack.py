"""Compact paired evidence for real clipped and uninterrupted play."""
from __future__ import annotations

import numpy as np

from common import summarize, ratio
import cold_bridge as bridge
import cold_score as report
import cold_features as inputs
import cold_model as model

TAGS=((report.TAG,22),(bridge.TAG,22))
MODES=(*model.CONDITIONS,*bridge.REPLAY)
BASES=dict(normal="normal",running="normal",boundary="normal",clipped="boundary",tuned="clipped",mixed="clipped",
           bridge="clipped",patient="clipped",halves="normal",halvesThree="normal")


def pairing(rows,baseline):
    def hitset(q):
        identifiers={(g,j)for g,item in enumerate(q)for j in item["hits"]}
        if len(identifiers)!=sum(x["tp"]for x in q):
            raise ValueError("phase identity mismatch")
        return identifiers
    merged,prior=hitset(rows),hitset(baseline)
    n=sum(r["ref"]for r in rows)
    if n!=sum(r["ref"]for r in baseline) or len(merged|prior)>n:
        raise ValueError("different reference populations")
    return dict(gained=len(merged-prior),lost=len(prior-merged),same=len(merged&prior),neither=n-len(merged|prior),
          better=sum(q["tp"]>p["tp"]for q,p in zip(rows,baseline,strict=True)),
          worse=sum(q["tp"]<p["tp"]for q,p in zip(rows,baseline,strict=True)))


def combine(values):
    return {k:sum(s[k]for s in values)for k in values[0]}


def early(d):
    if "earlyHits"in d:
        return [d["earlyHits"],d["early"]]
    items=[value for tag,value in d["stages"].items()if tag!="late"]
    return [sum(q["matched"]for q in items),sum(q["shown"]for q in items)]


def metrics(rows,name,steps):
    data=[g[name]for g in rows]
    base=BASES[name]
    other=[g[base]for g in rows]
    counts=summarize(data)
    paired=pairing(data,other)
    first,total=(sum(arr)for arr in zip(*(early(t)for t in data),strict=True))
    delay=[e for q in data for e in q["delay"]]
    if len(delay)!=counts["tp"]or paired["same"]+paired["gained"]!=len(delay):
        raise ValueError("changed alignment")
    more={}
    if name in model.CONDITIONS:
        stages={k:combine([q["stages"][k]for q in data])for k in report.BINS}
        if (sum(p["steps"]for p in stages.values())!=steps or sum(p["matched"]for p in stages.values())!=len(delay)
                or sum(p["shown"]for p in stages.values())!=counts["pred"]):
            raise ValueError("different elapsed-time bands")
        more.update(stages=stages,cut=[min(q["cut"]for q in data),max(q["cut"]for q in data)])
    return dict(**counts,base=base,paired=paired,early=total,earlyHits=first,median=float(np.median(delay))/10 if delay else None,
                opp=sum(q["opposite"]for q in data),shift=sum(q["shift"]for q in data),
                per90=round(counts["fp"]*27000/steps,5),**more)


def foreign(main,switched):
    groups={}
    for scope,profile in main["groups"].items():
        matrix={}
        for perspective,settings in profile["rows"].items():
            cells={k:dict(median=q["median"],times={sec:p["found"]for sec,p in q["times"].items()})for k,q in settings.items()}
            for k in bridge.US:
                cells[k]=switched["groups"][scope][k][perspective]
            for row in cells.values():
                observed=list(row["times"].values())
                if observed!=sorted(observed)or not observed[-1]<=profile["n"]:
                    raise ValueError("not the same sequence base")
            matrix[perspective]=cells
        groups[scope]=dict(n=profile["n"],progress=profile["possible"],views=matrix)
    return groups


def collect():
    f,r,m,b=inputs.version(),report.version(),model.version(),bridge.version()
    views=[]
    games={}
    detail=[]
    trials=[model.checked(key,fold,m)for key,fold in model.design().items()]
    stored={k:report.checked(k,r)for k in (*inputs.f.keys(),*report.EXTERNAL_INPUTS)}
    switch={k:bridge.checked(k,b)for k in stored}
    for key in inputs.f.keys():
        info=inputs.checked(key,f)
        detail.append(info)
        source=stored[key]
        row={**source["views"],**switch[key]["views"]}
        if source["fold"]!=switch[key]["label"] or source["steps"]!=info["points"] or set(row)!=set(MODES):
            raise ValueError("inconsistent model partitions")
        views.append(row)
        games[key]={name:dict(tp=x["tp"],ref=x["ref"],pred=x["pred"],cut=x.get("cut"),
                          early=early(x),gained=pairing([x],[row[BASES[name]]])["gained"],
                          lost=pairing([x],[row[BASES[name]]])["lost"])for name,x in row.items()}
    sizes={k:sum(r[k]for r in detail)for k in ("pieces","points","ready","late","probes","moved","tiny")}
    if (len(views),sizes["points"])!=(20,591139):
        raise ValueError("missing match")
    summary={name:metrics(views,name,sizes["points"])for name in MODES}
    if (summary["normal"]["tp"],summary["normal"]["pred"],summary["normal"]["ref"])!=(143,418,296):
        raise ValueError("previous calibration not reproduced")
    for tag in report.BINS:
        if len({(q["stages"][tag]["marked"],q["stages"][tag]["comparable"])for q in summary.values()if "stages"in q})!=1:
            raise ValueError("missing control times")
    tests={name:sum(d[name]for d in trials)for name in ("probes","compared","afterEight")}
    checks=sum(d["checks"]for d in switch.values())
    initial=sum(d["control"]for d in switch.values())
    groups={k:foreign(stored[k],switch[k])for k in report.EXTERNAL_INPUTS}
    foreignFit=next(t for t in trials if t["signature"]["label"]==model.EXTERNAL)
    coverage=np.sum(list(foreignFit["changed"].values()),axis=0).tolist()
    return dict(matches=games,methods=summary,detail=sizes,largest=max(x["maximum"]for x in detail),probes=tests,
            initial=initial,prefix=checks,abroad=groups,cuts=foreignFit["thresholds"],coverage=coverage)


def game_csv(q):
    for key,arms in q["matches"].items():
        for mode,r in arms.items():
            yield dict(game=key,condition=mode,compared_to=BASES[mode],cut=r["cut"],tp=r["tp"],pred=r["pred"],ref=r["ref"],
                earlyHit=r["early"][0],early=r["early"][1],gained=r["gained"],lost=r["lost"])


def band_csv(q):
    for mode in model.CONDITIONS:
        for age,r in q["methods"][mode]["stages"].items():
            yield dict(condition=mode,age=age,**r,average_vote=ratio(r["support"],r["comparable"]),
                         sufficient=ratio(r["passing"],r["comparable"]))


def clips_csv(q):
    for name,d in q["abroad"].items():
        for scope,v in d.items():
            for direction,rows in v["views"].items():
                for state,p in rows.items():
                    yield dict(source=name,scope=scope,direction=direction,mode=state,n=v["n"],
                        by2=p["times"]["20"],by4=p["times"]["40"],by8=p["times"]["80"],
                        any_time=p["times"]["999"],median=p["median"])


if __name__=="__main__":
    q=collect()
    print("exports",*(len(list(f(q)))for f in (game_csv,band_csv,clips_csv)))
    print(q["probes"],q["detail"],q["initial"],q["coverage"],q["prefix"])
    for k,d in q["methods"].items():
        print(k,d["tp"],d["pred"],d["earlyHits"],d["early"],d["per90"],d["paired"])

