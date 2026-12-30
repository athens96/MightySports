"""Tournament-wide comparisons. Keep each match's observations together."""
from __future__ import annotations

from collections import Counter, defaultdict
from functools import lru_cache
import math
import statistics

import numpy as np
from scipy.stats import rankdata

from common import ratio
from fifa_extract import require

REPS=2000


@lru_cache(None)
def weights():
    w=np.random.default_rng(132022).multinomial(64,np.full(64,1/64),size=REPS)
    w.setflags(write=False)
    return w.astype(float)


def show(value):
    return round(float(value),7) if value is not None and math.isfinite(value) else None


def mean(values):
    q=[v for v in values if v is not None]
    return statistics.fmean(q) if q else None


def association(x,y):
    require(len(x)==len(y),"rank lengths")
    if len(x)<3 or min(len(set(x)),len(set(y)))<2:return None
    return show(np.corrcoef(rankdata(x),rankdata(y))[0,1])


def average(pairs,draws=False):
    by_game=np.zeros((64,2))
    for game,value in pairs:
        if value is None:continue
        require(1<=game<=64 and math.isfinite(value),"sample")
        by_game[game-1]+=(value,1)
    total,n=by_game.sum(axis=0)
    group=dict(n=int(n),games=int(np.count_nonzero(by_game[:,1])),mean=show(total/n)if n else None)
    if draws:
        samples=weights()@by_game
        samples=samples[samples[:,1]>0]
        group["draws"]=len(samples)
        group["interval"]=list(map(show,np.quantile(samples[:,0]/samples[:,1],[.025,.975])))if len(samples)else None
    return group


def top(values,k):
    """Expected inclusion under a uniform tie-break at the cutoff."""
    require(k>=1 and len(values)>=k and all(math.isfinite(x)for x in values),"ranking size")
    edge=sorted(values,reverse=True)[k-1]
    high=sum(s>edge for s in values)
    same=sum(s==edge for s in values)
    share=(k-high)/same
    result=[1. if x>edge else share if x==edge else 0. for x in values]
    require(abs(sum(result)-k)<1e-9,"tie accounting")
    return result


def ranking(ref,values,k):
    if not ref or max(ref)<=0 or len(ref)<k:return None
    a,b=top(ref,k),top(values,k)
    return math.fsum(x*y for x,y in zip(a,b,strict=True))/k


def order(data,tolerance=0):
    """Agreement about which team ranks higher. Predicted ties score half."""
    pairs=defaultdict(list)
    for row in data:pairs[row["game"]].append(row)
    counts=Counter()
    for group in pairs.values():
        require(len(group)<=2, "one opponent pair only")
        if len(group)<2:
            counts["unpaired"]+=1
            continue
        a,b=group
        difference=a["truth"]-b["truth"]
        if abs(difference)<=tolerance:
            counts["officialTie"]+=1
            continue
        if a["value"]is None or b["value"]is None:
            counts["missing"]+=1
            continue
        gap=a["value"]-b["value"]
        outcome="tie"if abs(gap)<1e-8 else "yes"if gap*difference>0 else "no"
        counts[outcome]+=1
    n=counts["tie"]+counts["yes"]+counts["no"]
    return dict(n=n,same=counts["yes"],lost=counts["no"],tie=counts["tie"],missing=counts["missing"],
                unpaired=counts["unpaired"],officialTie=counts["officialTie"],
                score=ratio(counts["yes"]+.5*counts["tie"],n))

