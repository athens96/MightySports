"""Review 1 Hz tactical displays, including no-play and wrong-team opportunities."""
from __future__ import annotations

from collections import defaultdict
import numpy as np

from common import rates, ratio, summarize
from block_inputs import SIDES, KINDS, check
from block_metrics import BLOCKS, index
from block_learning import TREE, LIVE
import phase_overlap as phases
import fifa_metrics as metrics

DIRECT=("desk",*LIVE)
SHIFTS=("now","hold","offset")


def available(kind):
    return LIVE if kind=="high" else DIRECT


def existing(key, view, tick, half):
    frame=phases.trace(key,view)["frames"]
    verdicts={k:np.zeros((2,len(frame)),bool)for k in ("low","mid")}
    check(len(frame)==len(tick),"different 1 Hz board grid")
    for i,(scene,second,*both) in enumerate(frame):
        check(scene==half[i] and second*10==tick[i]and len(both)==2,"same moment")
        for a,(_,_,_,choices) in enumerate(both):
            for k,v in verdicts.items():
                v[a,i]=k in choices
    return verdicts


def winner(ballots):
    n=ballots.sum(axis=2)
    check(ballots.ndim==3 and ballots.shape[0]==2 and ballots.shape[2]==5 and
          ((n==TREE)|(n==0)).all() and np.array_equal(n[0],n[1]),"motion ballot shape")
    # Missing-ball rows have all votes at 0, and are deliberately left uncalled.
    return np.argmax(ballots,axis=2)-1,n[0]>0


def timing(calls,half,mode):
    if mode=="now":return calls
    if mode=="hold":
        held=np.zeros_like(calls)
        held[:,1:]=calls[:,1:]&calls[:,:-1]&(half[1:]==half[:-1])[None,:]
        return held
    check(mode=="offset","time index")
    moved=np.zeros_like(calls)
    for p in (1,2):
        mask=half==p
        moved[:,mask]=np.roll(calls[:,mask],60,axis=1)
    check(np.array_equal(calls.sum(axis=1),moved.sum(axis=1)),"clock control changes totals")
    return moved


def stats(calls,truth,prepared):
    included=calls&truth
    all_calls=int(calls.sum())
    a,b,c=int(included.sum()),all_calls,int(truth.sum())
    check(calls.shape==truth.shape and not truth.all(axis=0).any(),"one defending team")
    ready=int((truth&prepared[None,:]).sum()) if prepared is not None else None
    if ready is not None:check(a<=ready and not calls[:,~prepared].any(),"motion availability")
    return dict(point=rates(a,b,c),both=int((calls[0]&calls[1]).sum()),wrong=int((calls&truth[::-1]).sum()),
                ready=ready)


def spans(half,tick):
    bins=[]
    for epoch in (1,2):
        ix=np.flatnonzero(half==epoch)
        check(len(ix) and (np.diff(tick[ix])==10).all() and (np.diff(ix)==1).all(),"integer grid")
        # Relative time from first available sampled second in this period.
        for left in range(0,len(ix),300):
            pos=ix[left:left+300]
            bins.append(dict(half=epoch,elapsed=left,first=int(tick[pos[0]]//10),count=len(pos),index=int(pos[0])))
    check(sum(e["count"]for e in bins)==len(tick),"window partition")
    return bins


def transitions(labels,kind,tick,which,truth,ready):
    groups={q["index"]:q for q in labels if q["kind"]==kind}
    positions=defaultdict(list)
    for side,i in zip(*np.nonzero(truth),strict=True):
        ident=which[i]
        check(ident in groups and SIDES[side]==groups[ident]["side"],"scoring in wrong phase")
        positions[ident].append(int(i))
    cases=[]
    for rid,q in groups.items():
        available_ticks=positions[rid]
        who=SIDES.index(q["side"])
        cases.append(dict(start=q["start"],end=q["end"],scene=q["scene"],team=who,cols=available_ticks,
                samples=len(available_ticks),ready=int(ready[available_ticks].sum())))
    return cases


def reaches(cases,tick,call):
    latencies=[]
    for c in cases:
        first=next((i for i in c["cols"]if call[c["team"],i]),None)
        if first is not None:
            stamp=int(tick[first])
            check(c["start"]<=stamp<c["end"],"episode alignment")
            latencies.append(stamp-c["start"])
    return latencies


def analyse(key,view,labels,d,votes):
    ix=d["tick"]%10==0
    y=d["truth"][:,ix]
    tick=d["tick"][ix]
    half=d["scene"][ix]
    slices=spans(half,tick)
    selected=existing(key,view,tick,half)
    learned={}
    ready=None
    for feature in LIVE:
        learned[feature],active=winner(votes[feature])
        check(len(active)==len(tick) and (ready is None or np.array_equal(active,ready)),"different support")
        ready=active
    study={}
    for kind in BLOCKS:
        observations=available(kind)
        actual=y==index(kind)
        cases=transitions(labels,kind,tick,d["phase"][ix],actual,ready)
        scorecard={}
        windows=[]
        for method in observations:
            guess=selected[kind]if method=="desk"else learned[method]==index(kind)
            modes={}
            for mode in SHIFTS:
                call=timing(guess,half,mode)
                qs=stats(call,actual,ready if method!="desk" and mode!="offset" else None)
                qs["delays"]=reaches(cases,tick,call)
                qs["retained"]=int(timing(call,half,"hold").sum())
                modes[mode]=qs
                if mode!="offset":
                    windows.append(call)
            scorecard[method]=modes
        for s in slices:
            period=slice(s["index"],s["index"]+s["count"])
            display=[]
            for i in range(2):
                correct=actual[i,period]
                row=[int(correct.sum()),int((correct&ready[period]).sum())]
                for active in windows:
                    here=active[i,period]
                    row.extend([int(here.sum()),int((here&correct).sum())])
                display.append(row)
            s[kind]=display
        study[kind]=dict(actions=scorecard,phases=len(cases),sampled=sum(c["samples"]>0 for c in cases),
                         observed=sum(c["ready"]>0 for c in cases))
    for w in slices:
        del w["index"]
    return dict(seconds=len(tick),ready=int(ready.sum()),data=study,windows=slices)


def aggregate(items):
    result={}
    for kind in BLOCKS:
        data=[q["data"][kind]for q in items]
        totals={name:sum(s[name]for s in data)for name in ("phases","sampled","observed")}
        methods={}
        for method in available(kind):
            outcomes={}
            for timing_id in SHIFTS:
                sample=[s["actions"][method][timing_id]for s in data]
                score=summarize([q["point"] for q in sample])
                values=[d/10 for q in sample for d in q["delays"]]
                quants=np.quantile(values,[.5,.9])if values else (None,None)
                span=dict(episodes=len(values),byOne=sum(x<=1 for x in values),byThree=sum(x<=3 for x in values),
                          median=metrics.show(quants[0]),p90=metrics.show(quants[1]))
                cover=sum(q["ready"]for q in sample) if method!="desk" and timing_id!="offset" else None
                counts={p:sum(q[p] for q in sample)for p in ("both","wrong","retained")}
                check(len(values)<=totals["sampled"] and span["byOne"]<=span["byThree"]<=span["episodes"],
                     "unreachable episode")
                outcomes[timing_id]=dict(**score,**span,**counts,ready=cover,
                         secondsKnown=ratio(score["tp"],cover) if cover is not None else None)
            methods[method]=outcomes
        result[kind]={**totals,"methods":methods}
    return dict(seconds=sum(s["seconds"]for s in items),ready=sum(s["ready"]for s in items),kinds=result)

