"""Check the fixed 2021 gate in 2022. TACDEC, Kassab et al. doi:10.1145/3625468.3652166."""
from __future__ import annotations

from common import load,file_hash
import tac_pack as pack
import tac_run as app
import tac_cue_score as measure
import tac_cues as images
import tac_fit as fit
import tac_source as source

TAG=measure.TAG
SPLITS=("tune","test")
EVENTS=("passes","turnovers","shots")
PRIMARY="combined3"


def documents(part,condition):
    measure.signature()
    digest=file_hash(fit.PLAN)
    group=images.groups()[part]
    refs=source.labels()
    docs=[]
    for r in group:
        d=load(measure.dest(r,condition))
        if (d["key"],d["game"],d["year"],d["method"],d["revision"])!=(
                r["key"],r["game"],r["year"],condition,digest):
            raise ValueError("wrong clip or condition")
        ref=refs[r["key"]]
        indices=pack.measure.indices(r["n"],images.HZ)
        hand=pack.measure.labelled(ref,measure.CLOCK)
        both={k for i,a,b,k,p,prior in hand if not p}==set(pack.measure.KINDS)
        if condition=="joint":
            manual=load(pack.measure.dest(r,"standard"))
            pack.verify(manual,r,ref,"standard",pack.measure.revision())
            episodes=manual["clocks"][measure.CLOCK]
        for v,(idx,a,b,kind,p,prior)in zip(d["records"],hand,strict=True):
            n=sum(a<=i<=b for i in indices)
            if (v["n"],v["index"],v["kind"],v["partial"],v["prior"],v["mixed"])!=(n,idx,kind,p,prior,both):
                raise ValueError("wrong population")
            if condition=="joint" and v["base"]!=episodes[idx]["play"]:
                raise ValueError("not the same product")
            if condition=="solo" and (v["base"]!=n or any(v["events"])):
                raise ValueError("not the standalone test")
            if not 0<=v["base"]<=n or len(v["events"])!=len(EVENTS):
                raise ValueError("unexpected output")
            for cut in measure.THRESHOLDS:
                for key in measure.OUTCOMES:
                    h=v["predictions"][cut][key]
                    if not 0<=h["keep"]<=v["base"]:
                        raise ValueError("gate cannot add labels")
                    if any(not 0<=x<=y for x,y in zip(h["events"],v["events"],strict=True)):
                        raise ValueError("gate cannot add events")
        docs.append(d)
    return docs


def groups(docs,kind,slice_name):
    return [[x for d in items for x in d["records"] if x["kind"]==kind and measure.selected(x,slice_name)]
            for _,items in pack.by_match(docs)]


def summation(docs):
    summary={}
    for label in pack.measure.KINDS:
        slices={}
        for subset in measure.SLICES:
            paired=groups(docs,label,subset)
            pool=[r for p in paired for r in p]
            table={}
            for cut in measure.THRESHOLDS:
                methods={}
                for model in measure.OUTCOMES:
                    metric=measure.counts(pool,cut,model)
                    if subset=="all":
                        per=[measure.counts(p,cut,model)for p in paired]
                        if any(sum(q[k]for q in per)!=metric[k]for k in (
                                "kept","base","samples","baseHalf","afterHalf","baseAny","afterAny","eligible")):
                            raise ValueError("game count discrepancy")
                        metric["pass"]=pack.interval([(q["kept"],q["samples"])for q in per])
                        metric["loss"]=pack.interval([(q["removed"],q["samples"])for q in per])
                        metric["dropped"]=sum(q["removed"]>0 for q in per)
                        # Compare both gates on the same frames, aggregated by the same matches.
                        centre=[measure.counts(p,cut,"middle3")for p in paired]
                        metric["vsCentre"]=pack.interval([(x["kept"]-y["kept"],x["samples"])
                                                          for x,y in zip(per,centre,strict=True)])
                    methods[model]=metric
                table[cut]=methods
            slices[subset]=table
        for cut in measure.THRESHOLDS:
            for model in measure.OUTCOMES:
                total,full,partial,mixed=(slices[s][cut][model]for s in measure.SLICES)
                for key in ("samples","base","kept","removed","labels","eligible","baseHalf",
                            "afterHalf","baseAny","afterAny"):
                    if total[key]!=full[key]+partial[key]or full[key]<mixed[key]:
                        raise ValueError("inconsistent subgroup")
        summary[label]=slices
    return summary


def check_against_product(year,study):
    mode=year["modes"]["standard"]
    for kind in pack.measure.KINDS:
        for subset in ("all","complete","partial"):
            app_data=mode["byKind"][kind][subset]
            before=study[kind][subset]["preserve"][PRIMARY]
            if (before["base"],before["samples"],before["labels"],before["baseAny"],before["baseHalf"])!=(
                    app_data["play"],app_data["n"],app_data["sections"],app_data["playAny"],app_data["half"]):
                raise ValueError("TACDEC populations differ")
            if any(x>app_data[key] for x,key in zip(before["events"],app.ACTIONS,strict=True)):
                raise ValueError("more events on active frames than available")


def collect(conditions=measure.CONDITIONS,tac=None):
    _,plan=fit.restore()
    results={}
    trials=images.groups()
    scope={k:dict(games=len({q["game"]for q in v}),clips=len(v))for k,v in trials.items()}
    if plan["fit"]!=[r["key"]for r in trials["fit"]] or plan["tune"]!=[r["key"]for r in trials["tune"]]:
        raise ValueError("different training data")
    for part in SPLITS:
        season={}
        for kind in conditions:
            docs=documents(part,kind)
            season[kind]=summation(docs)
            if kind=="solo" and part=="tune":
                for model,x in plan["selection"].items():
                    for label in pack.measure.KINDS:
                        m=season[kind][label]["all"]["preserve"][model]
                        if (m["samples"],m["kept"])!=(x[label],x["pass"+label.title()]):
                            raise ValueError("selection set changed")
            if kind=="joint" and part=="test" and tac is not None:
                check_against_product(tac["years"]["2022"],season[kind])
        if "joint"in season:
            for label in pack.measure.KINDS:
                for cut in measure.THRESHOLDS:
                    for key in measure.OUTCOMES:
                        for sub in measure.SLICES:
                            a,b=(season[k][label][sub][cut][key] for k in ("solo","joint"))
                            if any(a[k]!=b[k] for k in ("eligible","samples","labels")) or any(
                                    a[k]<b[k]for k in ("kept","removed","afterAny","afterHalf")):
                                raise ValueError("combined selection is not a subset")
        results[part]=season
    return dict(data=results,scope=scope,repetitions=pack.REPS,
                settings={k:plan[k]for k in ("trees","goal","learn","selection")})


def match_rows(summary):
    for part,variants in summary["data"].items():
        for condition in variants:
            data=documents(part,condition)
            for game,group in pack.by_match(data):
                for kind in pack.measure.KINDS:
                    pool=[r for d in group for r in d["records"] if r["kind"]==kind]
                    for cut in measure.THRESHOLDS:
                        for method in measure.OUTCOMES:
                            x=measure.counts(pool,cut,method)
                            before=x.pop("events")
                            after=x.pop("retained")
                            value=summary["settings"]["selection"][method]["minimum"]if cut=="preserve"else fit.TREES//2
                            yield dict(game=game,year=group[0]["year"],part=part,clips=len(group),condition=condition,
                                       scene=kind,method=method,rule=cut,minimum=value,**x,
                                       **{k+"_before":q for k,q in zip(EVENTS,before,strict=True)},
                                       **{k+"_after":q for k,q in zip(EVENTS,after,strict=True)})


if __name__=="__main__":
    data=collect()
    for part,groupset in data["data"].items():
        for condition,summary in groupset.items():
            for name,labels in summary.items():
                q=labels["all"]["preserve"][PRIMARY]
                print(part,condition,name,q["kept"],q["base"],q["samples"],q["loss"],flush=True)

