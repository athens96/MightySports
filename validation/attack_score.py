"""Score frozen alerts and legacy readings on exactly the same match, side and clock."""
from __future__ import annotations

import argparse
from collections import Counter
import numpy as np

from common import OUT,HERE,file_hash,guard,load,save
from matchers import rate
import attack_alerts as a
import attack_features as f
import attack_models as m
import counter_score as c
import phase_overlap as phase

TAG="attack-score"
CONTROL=("inside","plus3","opposite","late")
STRATA=("own","other","repeat","unmarked")
POLICIES=("balanced","selective")
APP=("native","first","long")


def version():
    return guard(TAG,[HERE/k for k in ("ATTACK_LAB.md","attack_features.py","attack_models.py","attack_alerts.py",
                 "attack_score.py","counter_score.py","phase_overlap.py","matchers.py")])


def target(key,arm,kind):
    return OUT/TAG/arm/kind/(key+".json")


def references(key,kind):
    all_rows=phase.labels(key,load(f.BASE/f"{key}.json"))
    return all_rows,[r for r in all_rows if r["kind"]==kind]


def signature(key,arm,kind,fold,rev):
    return dict(code=rev,alerts=file_hash(a.target(arm,kind,fold)),labels=file_hash(phase.SKILL/f"{key}_phases_of_play.csv"),
                original={k:file_hash(c.path(key,k))for k in APP})


def compare(events,refs,clock,scene):
    limits={}
    for half in (1,2):
        samples=clock[scene==half]
        limits[half]=int(samples[0]),int(samples[-1]+2)
    def drift(q):
        left,right=limits[q["scene"]]
        return dict(q,t=left+(q["t"]-left+600)%(right-left))
    others=[dict(q,side=phase.OTHER[q["side"]])for q in events]
    skew=[drift(q)for q in events]
    scores={}
    raw=None
    for name,calls,d in (("inside",events,0),("plus3",events,30),("opposite",others,0),("late",skew,0)):
        pairs=phase.pairing(calls,refs,d)
        scores[name]=rate(calls,refs,pairs)
        if name=="inside":
            raw=pairs
    if scores["inside"]["tp"]>scores["plus3"]["tp"]:
        raise ValueError("relaxed match lost detections")
    return scores,raw


def available(refs,clock,scene,ready):
    two=np.r_[False,ready[1:]&ready[:-1]&(scene[1:]==scene[:-1])&(np.diff(clock)==2)]
    result=[]
    for row in refs:
        i,j=np.searchsorted(clock,[row["start"],row["end"]])
        same=scene[i:j]==row["scene"]
        result.append([int(same.any()),int((ready[i:j]&same).any()),int((two[i:j]&same).any())])
    return result


def score(events,all_rows,refs,tick,scene,usable):
    # No raw supplier info reaches the classifier. Enrich the stored *evaluation*
    # only after the onsets for every tested and calibration match are fixed.
    stats,pairs=compare(events,refs,tick,scene)
    observed=available(refs,tick,scene,usable)
    table={j:i for i,j in pairs}
    matched={i:j for i,j in pairs}
    cases=[]
    for j,r in enumerate(refs):
        alert=events[table[j]]if j in table else None
        dt=alert["t"]-r["start"] if alert else None
        if alert and (not observed[j][2]or not 0<=dt<r["end"]-r["start"]):
            raise ValueError("alert is outside the same-team opportunity")
        cases.append([r["index"],*observed[j],dt,r["phase"]])
    begin=np.asarray([q["start"]for q in all_rows])
    context=Counter(dict.fromkeys(STRATA,0))
    history=[]
    for i,r in enumerate(events):
        p=int(np.searchsorted(begin,r["t"],side="right"))-1
        position=all_rows[p] if p>=0 and all_rows[p]["scene"]==r["scene"] and r["t"]<all_rows[p]["end"] else None
        if i in matched:
            if position!=refs[matched[i]] or position["owner"]!=r["side"]:
                raise ValueError("inconsistent evaluation interval")
            result="hit"
        elif position is None:
            result="unmarked"
        elif position["owner"]!=r["side"]:
            result="other"
        elif position["kind"]==r["kind"]:
            result="repeat"
        else:
            result="own"
        if result!="hit":
            context[result]+=1
        history.append([r["scene"],r["t"],r["side"],r["vote"],result,
                       position["index"] if position else None,position["phase"] if position else None])
    if sum(context.values())!=stats["inside"]["fp"] or len(observed)!=stats["inside"]["ref"]:
        raise ValueError("incomplete false-onset partition")
    return dict(scores=stats,cases=cases,events=history,unmatched=dict(context))


def controls(key,kind,refs,rev):
    reference=[q["index"]for q in refs]
    rows={}
    for arm in APP:
        saved=c.checked(key,arm,rev)["cells"]["5"]["detail"][kind]
        if [e[0]for e in saved["cases"]]!=reference:
            raise ValueError("different episode list")
        stats={k:saved["ranks"]["only"]["scores"][k]for k in CONTROL}
        hits=[v[0]for v in saved["cases"] if v[-1] is not None]
        if stats["inside"]["tp"]!=len(hits):
            raise ValueError("reference count changed")
        rows[arm]=dict(scores=stats,hits=hits)
    return rows


def check_onsets(raw,clock,scene,votes,cut):
    ix,sides=a.alerts(clock,scene,votes,cut)
    expected=[(int(clock[i]),int(scene[i]),f.SIDES[t],int(votes[t,i]))for i,t in zip(ix,sides,strict=True)]
    emitted=[(r["t"],r["scene"],r["side"],r["vote"])for r in raw]
    if expected!=emitted:
        raise ValueError("alert verification failed")


def score_fold(arm,kind,fold,revisions):
    rev,alert_rev,model_rev,prior=revisions
    d=a.checked(arm,kind,fold,alert_rev)
    fit=m.read(arm,kind,fold,model_rev)["fit"]
    if set(fit["counts"])!=set(fold["fit"])or set(fit["probes"])!=set(fold["test"]+fold["tune"]):
        raise ValueError("wrong games")
    outputs=[]
    with np.load(m.target(arm,kind,fold),allow_pickle=False)as cache:
        # Rebuild the entire calibration curve from the saved votes, then
        # check that the resulting threshold alone reproduces each test alarm.
        prepared={}
        for key in fold["tune"]:
            prepared[key]=a.sweep(key,kind,cache["game"+key],fold["tune"])
        if np.stack(list(prepared.values())).sum(axis=0).tolist()!=d["grid"]:
            raise ValueError("calibration mismatch")
        for key in fold["test"]:
            all_rows,refs=references(key,kind)
            tick,scene=a.stamps(key)
            votes=cache["game"+key]
            a.validate(tick,scene,votes)
            result={}
            for policy in POLICIES:
                output=d["test"][key][policy]
                shown=output["events"]
                cut=d["cuts"][policy]
                check_onsets(shown,tick,scene,votes,cut)
                local=score(shown,all_rows,refs,tick,scene,votes[0]>=0)
                chosen=d["grid"][cut-1] if cut else [0,0,d["grid"][0][2]]
                result[policy]=dict(**local,cut=cut,calibration=chosen,prefix=output["checks"])
            doc=dict(key=key,arm=arm,kind=kind,version=signature(key,arm,kind,fold,rev),
                   training=fold["fit"],validation=fold["tune"],excluded=fold["skip"],teams=fold["teams"],
                   counts=fit["counts"],probes=fit["probes"][key],clock=len(tick),ready=int(np.sum(votes[0]>=0)),
                   policies=result,app=controls(key,kind,refs,prior))
            save(target(key,arm,kind),doc)
            outputs.append(doc)
    return outputs


def checked(key,arm,kind,fold,rev):
    d=load(target(key,arm,kind))
    if d["version"]!=signature(key,arm,kind,fold,rev) or [d["key"],d["arm"],d["kind"]]!=[key,arm,kind] or d["teams"]!=fold["teams"]:
        raise ValueError("incompatible report")
    return d


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--kind",action="append",choices=m.KINDS)
    p.add_argument("--arm",action="append",choices=f.ARMS)
    opt=p.parse_args()
    versions=version(),a.version(),m.version(),c.version()
    for arm in opt.arm or f.ARMS:
        for kind in opt.kind or m.KINDS:
            documents=[d for fold in m.folds()for d in score_fold(arm,kind,fold,versions)]
            if sorted(r["key"]for r in documents)!=sorted(f.keys()):
                raise ValueError("incomplete test set")
            for k in POLICIES:
                print(arm,kind,k,*[sum(d["policies"][k]["scores"]["inside"][name]for d in documents)
                      for name in ("tp","pred","ref")],flush=True)
    if versions!=(version(),a.version(),m.version(),c.version()):
        raise ValueError("algorithm changed")


if __name__=="__main__":
    main()

