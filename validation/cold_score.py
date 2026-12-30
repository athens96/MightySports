"""Pair unchanged pass-like alerts with short-history variants on the same actual times."""
from __future__ import annotations

import argparse
import numpy as np

from common import OUT, HERE, load, save, file_hash, guard
import cold_model as model
import cold_features as cold
import attack_alerts as a
import attack_score as original
import transfer_score as ext
import transfer_echo as positions

TAG="history-score"
KIND=model.KIND
BINS=("two","four","eight","late")
KEYS=cold.f.SIDES
EXTERNAL_INPUTS=positions.clips.GROUPS


def version():
    return guard(TAG,[HERE/name for name in ("COLD_START.md","COLD_ALARMS.md","cold_features.py","cold_model.py",
                    "cold_score.py","attack_score.py","attack_alerts.py","transfer_score.py",
                    "transfer_signals.py","phase_overlap.py","matchers.py")])


def destination(key):
    return OUT/TAG/(key+".json")


def signature(key,fold,rev):
    extra=[positions.record(key),ext.record(key)]if key in EXTERNAL_INPUTS else [
            original.target(key,model.ARM,KIND),cold.record(key),original.phase.SKILL/f"{key}_phases_of_play.csv"]
    return dict(code=rev,inputs=[file_hash(p)for p in (model.path(fold),*extra)])


def bins(age):
    if not np.all(age>=0):
        raise ValueError("negative elapsed time")
    mask={"two":age<=20,"four":(age>20)&(age<=40),"eight":(age>40)&(age<80),"late":age>=80}
    if not np.all(np.stack(list(mask.values())).sum(axis=0)==1):
        raise ValueError("ambiguous age")
    return mask


def pulse(positive,eligible,stamps,part,votes,cut):
    # The denominator uses the same originally marked time on the + side.
    # The support comparison is restricted to snapshots possible in both arms.
    gap=np.r_[False,(np.diff(part)==0)&(np.diff(stamps)==2)]
    leader=(votes>=cut)&(votes>votes[::-1])
    previous=np.c_[np.zeros((2,1),dtype=bool),leader[:,:-1]]
    active=leader&previous&gap
    ready=positive&eligible
    values=votes[ready]
    return dict(marked=int(positive.sum()),comparable=int(ready.sum()),support=int(values.sum()),
                passing=int(leader[ready].sum()),twice=int(active[ready].sum()),
                unanimous=int(np.count_nonzero(values==64)))


def candidate(tick,groups,votes,cut):
    a.validate(tick,groups,votes)
    pos,side=a.alerts(tick,groups,votes,cut)
    if len(np.unique(pos))!=len(pos):
        raise ValueError("simultaneous call")
    tests=0
    for j in pos[::9]:
        i=int(np.searchsorted(groups,groups[j]))
        p,q=a.alerts(tick[i:j+1],groups[i:j+1],votes[:,i:j+1],cut)
        test=(pos>=i)&(pos<=j)
        if not np.array_equal(p+i,pos[test])or not np.array_equal(q,side[test]):
            raise ValueError("changed clip reset")
        tests+=1
    return pos,side,tests


def actual(key,view,parts,tick,scene,age,marked,possible,votes,cut,all_refs,refs):
    pos,side,tests=candidate(tick,parts,votes,cut)
    events=[dict(scene=int(scene[j]),kind=KIND,t=int(tick[j]),side=KEYS[s],vote=int(votes[s,j]))
            for j,s in zip(pos,side,strict=True)]
    if view=="normal":
        d=load(original.target(key,model.ARM,KIND))["policies"][model.POLICY]
        if cut!=d["cut"]or [[r["scene"],r["t"],r["side"],r["vote"]]for r in events]!=[e[:4]for e in d["events"]]:
            raise ValueError("control alerts changed")
    aligned=original.score(events,all_refs,refs,tick,scene,votes[0]>=0)
    baseline=aligned["scores"]["inside"]
    if view=="normal"and baseline!=d["scores"]["inside"]:
        raise ValueError("matching changed")
    picks=aligned["events"]
    hits=sorted(p[5]for p in picks if p[4]=="hit")
    latency=[r[4]for r in aligned["cases"]if r[4]is not None]
    if len(set(hits))!=baseline["tp"]or len(hits)!=len(latency):
        raise ValueError("duplicate signal")
    stages={}
    for name,mask in bins(age).items():
        observed=mask[pos]
        selected=[p for p,keep in zip(picks,observed,strict=True)if keep]
        stage=pulse(marked&mask,possible,tick,parts,votes,cut)
        stage.update(shown=len(selected),matched=sum(p[4]=="hit"for p in selected),steps=int(mask.sum()))
        stages[name]=stage
    return dict(**baseline,stages=stages,hits=hits,delay=latency,probes=tests,
               opposite=aligned["scores"]["opposite"]["tp"],shift=aligned["scores"]["late"]["tp"],
               usable=int((votes[0]>=0).sum()),cut=cut,unmatched=aligned["unmatched"])


def score_game(key,label,doc,rev):
    sig=signature(key,label,rev)
    stamp,half=a.stamps(key)
    with np.load(cold.target(key),allow_pickle=False)as data:
        age,group,ready=[data[k]for k in ("age","group","ready")]
    refs,index=a.truth(key,KIND)
    phases,compared=original.references(key,KIND)
    if refs!=compared or len(age)!=len(stamp):
        raise ValueError("phase disagreement")
    marked=index>=0
    results={}
    with np.load(model.votes_path(label),allow_pickle=False)as bank:
        for name,(style,rule,reset)in model.CONDITIONS.items():
            votes=bank[key+"_"+style]
            part=group if reset else half
            if np.any(ready&(votes[0]<0)):
                raise ValueError("incompatible comparison")
            series=actual(key,name,part,stamp,half,age,marked,ready,votes,doc["thresholds"][rule],phases,refs)
            if reset and any((v["shown"]and not v["steps"])for v in series["stages"].values()):
                raise ValueError("invalid phase gate")
            results[name]=series
    if sig!=signature(key,label,rev):
        raise ValueError("inputs changed")
    return dict(key=key,version=sig,fold=label,steps=len(stamp),views=results)


def external_by_view(data,stored,key,thresholds):
    seen={}
    checks=0
    for view in model.SELECTED:
        source,criterion,_=model.CONDITIONS[view]
        cut=thresholds[criterion]
        streams={}
        for name in positions.ASSIGNMENTS:
            votes=stored[key+"_"+name+"_"+source]
            pos,who,verified=candidate(data["tick"],data["scene"],votes,cut)
            checks+=verified
            events=[[int(data["scene"][j]),round(float(data["clock"][j]),4),KEYS[w],int(votes[w,j])]
                    for j,w in zip(pos,who,strict=True)]
            streams[name]={model.ARM:{KIND:dict(events=events)}}
        seen[view]=ext.clip_slots(streams,data["shape"],data["duration"],model.ARM,KIND)
    return seen,checks


def ussf(key,doc,rev):
    label=model.EXTERNAL
    sig=signature(key,label,rev)
    initial=ext.checked(key,ext.version())
    baseline=initial["results"]["arms"][model.ARM][KIND]
    with np.load(positions.target(key),allow_pickle=False)as raw:
        arrays={k:raw[k] for k in ("tick","scene","clock","shape","duration")}
    with np.load(model.votes_path(label),allow_pickle=False)as stored:
        output,checks=external_by_view(arrays,stored,key,doc["thresholds"])
    a0,stop,x,t=positions.clips.play(key)
    if not np.array_equal(stop-a0,arrays["duration"]):
        raise ValueError("different clips")
    alerts=ext.us.mask(x,a0)
    groups={}
    for scope,ok in (("all",np.ones(len(a0),dtype=bool)),("clean",~alerts),("warnings",alerts)):
        table={}
        for direction in ext.CLIP_VIEWS:
            row={v:q[direction][ok]for v,q in output.items()}
            q=baseline[scope]["views"][direction]
            before=row["clipped"]
            if len(before)!=baseline[scope]["n"]or any(int(np.sum(before<=h))!=q["count"][str(h)]for h in ext.us.CUTS):
                raise ValueError("original clip result changed")
            detail={}
            for v,observed in row.items():
                first=observed[observed<999]
                times={}
                for h in ext.us.CUTS:
                    now=observed<=h
                    old=before<=h
                    times[str(h)]=dict(found=int(now.sum()),same=int((now&old).sum()),gained=int((now&~old).sum()),
                                  lost=int((old&~now).sum()),neither=int((~old&~now).sum()))
                detail[v]=dict(times=times,median=round(float(np.median(first))/10,3)if len(first)else None)
            table[direction]=detail
        groups[scope]=dict(n=int(ok.sum()),possible={str(h):int((arrays["duration"][ok]>h).sum())if h!=999 else int(ok.sum())
                                              for h in ext.us.CUTS},rows=table)
    if sig!=signature(key,label,rev):
        raise ValueError("input changed")
    return dict(key=key,version=sig,fold=label,probes=checks,groups=groups)


def checked(key,rev):
    q=load(destination(key))
    if q["key"]!=key or q["version"]!=signature(key,q["fold"],rev):
        raise ValueError("different replay")
    return q


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("labels",nargs="*")
    args=ap.parse_args()
    rev,previous=version(),model.version()
    study=model.design()
    for label in args.labels or [model.EXTERNAL,*(str(i)for i in range(1,19))]:
        fold=study[label]
        doc=model.checked(label,fold,previous)
        for key in EXTERNAL_INPUTS if label==model.EXTERNAL else fold["test"]:
            if not destination(key).is_file():
                result=ussf(key,doc,rev)if label==model.EXTERNAL else score_game(key,label,doc,rev)
                save(destination(key),result)
            x=checked(key,rev)
            if label==model.EXTERNAL:
                print(key,{name:d["times"]["999"]["found"]for name,d in x["groups"]["all"]["rows"]["shape"].items()})
            else:
                print(key,{name:[v["tp"],v["pred"]]for name,v in x["views"].items()})


if __name__=="__main__":
    main()

