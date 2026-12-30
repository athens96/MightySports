"""TACDEC gate measures on annotated samples only. Kassab et al., doi:10.1145/3625468.3652166."""
from __future__ import annotations
import argparse
from collections import Counter

import numpy as np

from common import OUT,HERE,load,save,guard,file_hash
import tac_clock
import tac_cues as images
import tac_fit as models
import tac_run
import tac_score as main
import tac_source as ref

TAG="tac-filter"
CLOCK="paper"
THRESHOLDS=("preserve","half")
CONDITIONS=("solo","joint")
SLICES=("all","complete","partial","mixed")
OUTCOMES=tuple(models.SELECTORS)


def signature():
    return guard(TAG,[HERE/f for f in ("tac_clock.py","tac_cue_score.py","tac_cues.py","tac_fit.py","tac_run.py",
                                        "tac_source.py","tac_score.py","TACDEC.md","TAC_CUES.md")])


def dest(row,kind):
    return OUT/TAG/kind/(row["key"]+".json")


def selected(m,kind):
    if kind=="all":
        return True
    if kind=="partial":
        return m["partial"]
    if kind=="complete":
        return not m["partial"]
    if kind=="mixed":
        return bool(m["mixed"] and not m["partial"])
    raise ValueError(kind)


def calls(votes,plan,cut):
    if cut not in THRESHOLDS:
        raise ValueError("threshold")
    chosen={}
    for name,(key,period)in models.SELECTORS.items():
        threshold=plan["selection"][name]["minimum"] if cut=="preserve"else models.TREES//2
        scores=models.recent(votes[key],period)
        chosen[name]=scores>=threshold
    return chosen


def input_mask(row,refs,kind):
    n=tac_clock.observed(row["n"],images.HZ)
    if kind=="solo":
        return np.ones(n,dtype=bool),np.zeros((n,len(tac_run.ACTIONS)),int)
    if kind!="joint":
        raise ValueError("invalid condition")
    source=tac_run.read(row,"standard",tac_run.revision())
    frame=main.frames(source,row,"standard")
    if list(frame)!=tac_clock.source_ids(row["n"],images.HZ):
        raise ValueError("different frames")
    app=load(main.dest(row,"standard"))
    if (app["key"],app["game"],app["mode"])!=(row["key"],row["game"],"standard"):
        raise ValueError("unexpected score")
    if main.analyse(frame,refs,CLOCK)!=app["clocks"][CLOCK]:
        raise ValueError("previous scoring changed")
    states=np.array([v["state"]=="play"for v in frame.values()])
    events=np.array([[v[k]for k in tac_run.ACTIONS]for v in frame.values()])
    return states,events


def evaluate(r,refs,kind,plan,digest):
    raw=models.read(r,digest)
    allowed,actions=input_mask(r,refs,kind)
    methods={key:calls(raw,plan,key) for key in THRESHOLDS}
    ids=np.asarray(tac_clock.source_ids(r["n"],images.HZ))
    if not all(q.shape==ids.shape for q in raw.values()):
        raise ValueError("wrong input")
    cuts=main.labelled(refs,CLOCK)
    mixed={k for i,a,b,k,p,earlier in cuts if not p}==set(main.KINDS)
    records=[]
    for i,a,b,outcome,partial,prior in cuts:
        mask=(ids>=a)&(ids<=b)
        before=mask&allowed
        events=actions[before].sum(axis=0)
        n=int(mask.sum())
        detail={}
        for cut,scores in methods.items():
            detail[cut]={}
            for method,signal in scores.items():
                remaining=before&signal
                detail[cut][method]=dict(keep=int(remaining.sum()),events=actions[remaining].sum(axis=0).tolist())
        records.append(dict(index=i,kind=outcome,partial=partial,prior=prior,mixed=mixed,n=n,base=int(before.sum()),
                            events=events.tolist(),predictions=detail))
    return dict(key=r["key"],game=r["game"],year=r["year"],method=kind,revision=digest,records=records)


def counts(series,cut,method):
    total=sum(x["n"]for x in series)
    baseline=sum(x["base"]for x in series)
    same=[q["predictions"][cut][method]for q in series]
    calls=sum(q["keep"] for q in same)
    if not 0<=calls<=baseline<=total:
        raise ValueError("invalid calls")
    previous=[sum(q["events"][i] for q in series)for i in range(len(tac_run.ACTIONS))]
    retained=[sum(q["events"][i] for q in same)for i in range(len(tac_run.ACTIONS))]
    at_least=lambda x:sum(q["n"]>0 and 2*x(q)>=q["n"] for q in series)
    return dict(samples=total,base=baseline,kept=calls,removed=baseline-calls,labels=len(series),
                eligible=sum(q["n"]>0 for q in series),baseHalf=at_least(lambda q:q["base"]),
                afterHalf=at_least(lambda q:q["predictions"][cut][method]["keep"]),
                baseAny=sum(q["base"]>0 for q in series),afterAny=sum(q["keep"]>0 for q in same),
                events=previous,retained=retained)


def run():
    cli=argparse.ArgumentParser()
    cli.add_argument("--condition",nargs="+",choices=CONDITIONS,default=CONDITIONS)
    cli.add_argument("--part",nargs="+",choices=["tune","test"],default=["tune","test"])
    args=cli.parse_args()
    signature()
    groups=images.groups()
    labels=ref.labels()
    _,plan=models.restore()
    digest=file_hash(models.PLAN)
    for part in args.part:
        for kind in args.condition:
            records=[]
            for r in groups[part]:
                doc=evaluate(r,labels[r["key"]],kind,plan,digest)
                records.extend(doc["records"])
                save(dest(r,kind),doc)
            for key in OUTCOMES:
                given=plan["selection"][key]
                a,b=(counts([q for q in records if q["kind"]==label],"preserve",key) for label in main.KINDS)
                if kind=="solo" and part=="tune":
                    assert [a["samples"],a["kept"],b["samples"],b["kept"]]==[
                        given["live"],given["passLive"],given["replay"],given["passReplay"]]
                print(part,kind,key,"live",a["kept"],a["base"],a["samples"],
                  "replay",b["kept"],b["base"],b["samples"],flush=True)


if __name__=="__main__":
    run()

