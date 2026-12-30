"""Causal trial signals. No shift dates, match result, shirt number or plan labels in rolling()."""
from __future__ import annotations
import numpy as np
from moment_source import SECTORS, FORMS, require
from moment_model import TREES

ARMS = ("app","lab")
CATALOG = tuple(sorted(set(FORMS)|{"235","3223","3241","325","424","532"}))
CUTS = (0,5,10,15,20,30,40,60,80,100,101)
SPAN = 120_000
LAST = 24
MINIMUM = 4
STREAK = 3
MAX_AGE = 60_000


def ranks(votes):
    # Return unique leaders and integer numerator/denominator of the margin.
    pair = np.partition(votes,-2,axis=1)[:,-2:]
    best = votes.argmax(axis=1)
    margin = pair[:,1]-pair[:,0]
    best[margin==0] = -1
    return best,margin,votes.sum(axis=1)


def rolling(period,ms,votes):
    n = len(period)
    require(votes.ndim==2 and votes.shape[0]==len(ms)==n and np.all(votes>=0), "vote rows")
    require(np.all(np.diff(period)>=0),"backward period")
    now, _, counts = ranks(votes)
    active = counts>0
    recent = np.zeros_like(votes,dtype=np.int64)
    support = np.zeros(n,dtype=int)
    for half in np.unique(period):
        indices = np.flatnonzero(period==half)
        ts = ms[indices]
        require(np.all(np.diff(ts)>=0),"backward clock")
        seen = indices[active[indices]]
        if not len(seen):
            continue
        # search by sequence index too, so a later event with the same clock is never included
        right = np.searchsorted(seen, indices, side="right")
        left = np.maximum(np.searchsorted(ms[seen], ts-SPAN, side="left"),right-LAST)
        partial = np.vstack((np.zeros(votes.shape[1],dtype=np.int64),votes[seen].cumsum(axis=0)))
        recent[indices] = partial[right]-partial[left]
        support[indices] = right-left
    lead,margin,total = ranks(recent)
    lead[support<MINIMUM] = -1
    return dict(single=now, active=active, lead=lead, margin=margin, total=total, support=support)


def actual_names(ids, inventory):
    return [inventory[j] if j>=0 else None for j in ids]


def observe(samples, votes, team, method):
    if not samples:
        require(len(votes)==0, "unexpected votes when no passes align")
        return []
    period = np.array([r["period"] for r in samples])
    stamp = np.array([r["ms"] for r in samples])
    phase = np.array([int(r["team"]!=team) for r in samples])
    if method=="app":
        labels = CATALOG
        v = np.zeros((len(samples),len(labels)),dtype=np.int32)
        for j,(q,p) in enumerate(zip(samples,phase,strict=True)):
            first = q["app"][p]
            if first:
                v[j,labels.index(first)] = 1
    else:
        require(method=="lab","unexpected arm")
        labels = FORMS
        v = votes[np.arange(len(samples)),phase].astype(np.int32)
        require(np.isin(v.sum(axis=1),[0,TREES]).all(),"tree count")
    record = rolling(period,stamp,v)
    single, lead = [actual_names(record[k],labels) for k in ("single","lead")]
    active,margin,total,support = [record[k].tolist() for k in ("active","margin","total","support")]
    # Only these observations, in release order, will reach the alert policy.
    return [(q["id"],q["period"],q["ms"],int(phase[i]),single[i],lead[i],active[i],margin[i],total[i],support[i])
            for i,q in enumerate(samples)]


def replay(timeline, team, opening, cut, board=False):
    require(cut in CUTS and team in (0,1),"policy")
    active = opening
    phase = last = None
    start, seen = 0, 0
    alerts, labels = [], []
    for seq,period,ms,side,instant,lead,fresh,margin,total,support in timeline:
        if period!=phase:
            last, phase, seen = None,period,0
        if not fresh or not lead or lead==active or margin*100<cut*total:
            last, seen = None,0
        else:
            if last!=lead or ms-start>MAX_AGE:
                last,start,seen = lead,ms,1
            else:
                seen += 1
            if seen>=STREAK:
                alerts.append(dict(id=seq, team=team, period=period, ms=ms, before=active, after=lead,
                                   start=start, support=support, votes=total, margin=margin))
                active = lead
                last,seen = None,0
        if board:
            labels.append(active)
    return alerts,labels

