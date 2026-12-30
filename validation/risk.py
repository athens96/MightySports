"""Does the displayed lane status help distinguish passes that actually connected?

Restrict to actual intended targets in the product's candidate set. Do not model
unattempted passes. Within-game comparisons use common support and equal weights.
A second leave-one-match-out audit uses only pre-pass geometry and lane flags.
"""
from __future__ import annotations
import collections
import math
import numpy as np
from common import CACHE,OUT,load,ratio,save

SEED=80713
DRAWS=10000


def geometry(r):
    _,_,length,dx=r["choice"]
    # 5 m cells with the two partial end bins pooled. Direction from the ratio
    # of progress to distance is independent of pass completion or trajectory.
    distance=min(6,max(1,int(length//5)))
    direction=-1 if dx/length<-.25 else 1 if dx/length>.25 else 0
    return distance,direction


def matched(rows):
    cells=collections.defaultdict(lambda:collections.defaultdict(list))
    for r in rows:
        kind=r["choice"][1]
        if kind in ("space","blocked"):
            cells[(r["side"],*geometry(r))][kind].append(r["outcome"]=="successful")
    total=n_open=n_blocked=0
    opened=blocked=0.
    pairs=0
    for cell in cells.values():
        a=cell["space"]
        b=cell["blocked"]
        w=min(len(a),len(b))
        if w:
            # Keep all observations in each cell. Both sides use the same
            # weight, limited by the smaller group. No random row selection.
            pairs+=1
            total+=w
            opened+=w*sum(a)/len(a)
            blocked+=w*sum(b)/len(b)
            n_open+=len(a)
            n_blocked+=len(b)
    return dict(cells=pairs,openSamples=n_open,blockedSamples=n_blocked,weight=total,openSum=opened,blockedSum=blocked)


def estimate(train,test):
    # Fixed, non-parametric calibration. Count a prior of 10 examples at the
    # global training rate per geometry cell and 10 at the geometry rate per
    # lane subgroup. This is a diagnostic only, separate from the product.
    cells=collections.defaultdict(collections.Counter)
    for row in train:
        cell=geometry(row)
        for key in ((),cell,(*cell,row["choice"][1])):
            cells[key][row["outcome"]=="successful"]+=1
    def smooth(bucket,parent):
        return (bucket[True]+10*parent)/(bucket.total()+10)
    base=cells[()][True]/cells[()].total()
    loss=collections.Counter()
    for row in test:
        cell=geometry(row)
        y=int(row["outcome"]=="successful")
        simple=smooth(cells[cell],base)
        enriched=smooth(cells[(*cell,row["choice"][1])],simple)
        for name,p in (("mean",base),("geometry",simple),("status",enriched)):
            loss[name]+=(y-p)**2
    return dict(n=len(test),**loss)


def interval(values):
    if not len(values):
        raise ValueError("empty sample")
    lo,hi=np.quantile(values,[.025,.975]).tolist()
    return [round(lo,6),round(hi,6)]


def rollup(parts):
    rng=np.random.default_rng(SEED)
    idx=rng.integers(0,len(parts),(DRAWS,len(parts)))
    def sums(key):
        x=np.asarray([r[key]for r in parts])
        return x.sum().item(),x[idx].sum(axis=1)
    def diff(x,y,d):
        u,bb=sums(x)
        v,cc=sums(y)
        n,dd=sums(d)
        valid=dd>0
        if not valid.any():
            return None
        return dict(a=round(u/n,7),b=round(v/n,7),difference=round((u-v)/n,7),
                    range=interval((bb[valid]-cc[valid])/dd[valid]),valid=int(valid.sum()),
                    positive=sum(r[x]>r[y] for r in parts),games=len(parts))
    return dict(matches=len(parts),weight=sums("weight")[0],cells=sums("cells")[0],
                openSamples=sums("openSamples")[0],blockedSamples=sums("blockedSamples")[0],
                matched=diff("openSum","blockedSum","weight"),brier=diff("geometry","status","n"),
                n=sums("n")[0],meanLoss=round(sums("mean")[0]/sums("n")[0],7),
                comparable=sums("available")[0],actualTopThree=diff("board3","nearest3","available"),
                actualFirst=diff("board1","nearest1","available"),perMatch=parts)


def group(path):
    docs={p.stem:load(p)for p in sorted(path.glob("*.json"))}
    if len(docs)!=20:
        raise ValueError("incomplete game set")
    targets={game:[q for q in rows if q["choice"]is not None]for game,rows in docs.items()}
    parts=[]
    for game,rows in targets.items():
        train=[q for k,other in targets.items()if k!=game for q in other]
        eligible=[q for q in docs[game]if q["target"]is not None and q["count"]]
        rest=dict(available=len(eligible))
        for field,key in (("rank","board"),("nearest","nearest")):
            for n in (1,3):
                rest[key+str(n)]=sum((q[field]or 99)<=n for q in eligible)
        parts.append(dict(key=game,**matched(rows),**estimate(train,rows),**rest))
    return rollup(parts)


if __name__=="__main__":
    for directory in sorted((CACHE/"decisions").glob("skill-*")):
        data=group(directory)
        save(OUT/"risk"/(directory.name+".json"),dict(seed=SEED,draws=DRAWS,**data))
        print(directory.name,{k:v for k,v in data.items() if k!="perMatch"})

