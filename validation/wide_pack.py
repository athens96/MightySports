"""Camera-dependent player experiments. Keep the same detection grid and separate estimates."""
from __future__ import annotations

from common import ratio
import panorama_pack as report
import wide_score as study


def group(items):
    results={}
    for variant in study.ARMS:
        val=[d["docs"][variant] for d in items]
        totals=report.metric(val)
        totals["extra"]=report.totals(r["extra"]for r in val)
        results[variant]=totals
    if len({q["samples"]for q in results.values()})!=1:
        raise ValueError("different input lengths")
    paired={}
    for a,b in study.PAIRS:
        key=a+"-"+b
        pair={k:report.totals(d["paired"][key][k]for d in items)for k in ("screen","second")}
        for t,r in pair.items():
            def matches(v):
                return results[v]["player"]["tp"]if t=="screen"else results[v]["windows"]["1"]["continuous"]
            def n(v):
                return results[v]["player"]["ref"]if t=="screen"else results[v]["windows"]["1"]["eligible"]
            if (r["both"]+r["first"]!=matches(a)or r["both"]+r["second"]!=matches(b)
                     or n(a)!=n(b) or n(a)!=sum(r.values())):
                raise ValueError("accounting mismatch")
        paired[key]=pair
    for name in ("live","review"):
        augmented=results[name]
        baseline=results["linked"]
        contact=augmented["player"]["tp"]-baseline["player"]["tp"]
        change=augmented["player"]["pred"]-baseline["player"]["pred"]
        if not (0<=contact<=augmented["extra"]["hit"]<=change==augmented["extra"]["pred"]):
            raise ValueError("recovery counts do not reconcile")
    return dict(clips=len(items),variants=results,paired=paired)


def collect():
    meta=study.media.media()
    rev=study.revision()
    plan=study.choice(meta,rev)
    reports={k:study.read(m,rev)for k,m in meta.items()}
    groups={}
    by_test=[k for k,m in meta.items()if m["split"]=="test"]
    if set(by_test)&set(plan["matches"]):
        raise ValueError("selection on test data")
    for split in ("all",*study.media.SPLITS):
        rows=[r for k,r in reports.items()if split=="all"or meta[k]["split"]==split]
        groups[split]=group(rows)
    for k,r in reports.items():
        groups[k]=group([r])
    return dict(groups=groups,chosen=plan["chosen"],candidates=plan["averages"],arms=list(study.ARMS),
                validation=plan["matches"])


def verify_grid(report,data):
    if not report.get("groups"):
        raise ValueError("official application run unavailable")
    for clip in report["clips"]:
        key=clip["meta"]["seq"]
        source=clip["video"]["modes"]["standard"]["all"]
        actual=data["groups"][key]["variants"]["app"]
        if (source["windows"]!=actual["windows"] or
             source["samples"]-1-clip["clock"]["standard"]["duplicate"]!=actual["samples"]):
            raise ValueError("actual app windows changed")


def video_rows(report):
    source=report["lab"]["groups"]
    for clip in report["clips"]:
        q=source[clip["meta"]["seq"]]
        for name,v in q["variants"].items():
            row=dict(**clip["meta"],condition=name,ids=v["ids"],idChanges=v["flips"],samples=v["samples"],
                     extra=v["extra"]["pred"],extraHits=v["extra"]["hit"],**v["player"])
            for k in ("identity","relaxed"):
                row.update({k+"_"+p:x for p,x in v[k].items()})
            for span,d in v["windows"].items():
                row.update({"seconds_"+span+"_"+p:x for p,x in d.items()})
            for i,label in enumerate(("lt6","lt10","lt16","ge16")):
                row.update({label+"_"+p:x for p,x in v["bins"][i].items()})
            yield row


def paired_rows(report):
    source=report["lab"]["groups"]
    for clip in report["clips"]:
        q=source[clip["meta"]["seq"]]
        for pair,d in q["paired"].items():
            a,b=pair.split("-")
            for level,counts in d.items():
                yield dict(**clip["meta"],firstRule=a,secondRule=b,level=level,**counts)


def development(plan):
    for key,items in plan["validation"].items():
        for k,r in items.items():
            w=r["windows"]["1"]
            yield dict(seq=key,method=k,chosen=k==plan["chosen"],**r["identity"],eligible=w["eligible"],
                       sustained=w["continuous"],share=ratio(w["continuous"],w["eligible"]),
                       meanID=plan["candidates"][k]["id"],meanContinuous=plan["candidates"][k]["continuous"])


def csv_files(report):
    return {"wide-tracks.csv":video_rows(report),"wide-pairs.csv":paired_rows(report),
            "wide-options.csv":development(report["lab"])}


if __name__=="__main__":
    d=collect()
    p=report.collect(True)
    verify_grid(p,d)
    p["lab"]=d
    print(d["chosen"],d["candidates"])
    for name,rows in csv_files(p).items():
        print(name,sum(1 for _ in rows))

