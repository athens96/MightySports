"""One-to-one scoring. Maximize the number of admissible pairs before minimizing error."""
from __future__ import annotations

import collections
import math
import numpy as np
from scipy.optimize import linear_sum_assignment
from common import rates,ratio


def assign(costs):
    a=np.asarray(costs,dtype=float)
    if not a.size:
        return []
    if a.ndim!=2 or np.any(a<0) or np.isnan(a).any():
        raise ValueError("nonnegative cost matrix required")
    ok=np.isfinite(a)
    if not ok.any():
        return []
    # A single forbidden match costs more than any set of valid matches combined.
    penalty=(float(a[ok].max())+1)*(min(a.shape)+1)
    x,y=linear_sum_assignment(np.where(ok,a,penalty))
    return [(int(i),int(j))for i,j in zip(x,y,strict=True)if ok[i,j]]


def grouped(pred,refs,fields,cost):
    def group(rows):
        data=collections.defaultdict(list)
        for j,item in enumerate(rows):
            data[tuple(item[k]for k in fields)].append(j)
        return data
    left,right=group(pred),group(refs)
    output=[]
    for key,ids in left.items():
        choices=right.get(key)
        if not choices:
            continue
        mat=[[cost(pred[i],refs[j]) for j in choices]for i in ids]
        output.extend((ids[a],choices[b]) for a,b in assign(mat))
    return sorted(output)


def pair(pred,refs,tol=.6,*,fields=("scene","side","track","other"),times=("from",)):
    def cost(p,q):
        dist=[abs(p[k]-q[k])for k in times]
        return sum(dist) if max(dist)<=tol+1e-6 else math.inf
    return grouped(pred,refs,fields,cost)


def rate(pred,refs,matches):
    if len(set(i for i,_ in matches))!=len(matches) or len(set(j for _,j in matches))!=len(matches):
        raise ValueError("nonunique pair")
    return rates(len(matches),len(pred),len(refs))


def wing(pred,refs,*,exact=True,tol=.6,runner_only=False):
    keys=["scene","side","track"]
    if exact:
        keys.append("kind")
    if not runner_only:
        keys.append("other")
    def cost(p,q):
        if not q["start"]-tol<=p["t"]<=q["end"]+tol:
            return math.inf
        return abs(p["t"]-(q["start"]+q["end"])/2)
    return grouped(pred,refs,keys,cost)


def describe(values):
    x=np.array([v for v in values if v is not None],dtype=float)
    if not np.isfinite(x).all():
        raise ValueError("nonfinite test")
    if not len(x):
        return {"n":0,"mean":None,"mae":None,"medianAbs":None,"p90Abs":None}
    ab=np.abs(x)
    return dict(n=int(len(x)),mean=round(float(np.mean(x)),5),mae=round(float(np.mean(ab)),5),
                medianAbs=round(float(np.median(ab)),5),p90Abs=round(float(np.quantile(ab,.90)),5))


def binary(pairs):
    items=list(pairs)
    for a,b in items:
        if type(a) is not bool or type(b) is not bool:
            raise ValueError("binary truth required")
    row=rates(sum(a and b for a,b in items),sum(a for a,b in items),sum(b for a,b in items))
    tn=len(items)-row["tp"]-row["fp"]-row["fn"]
    return dict(row,tn=tn,n=len(items),agreement=ratio(row["tp"]+tn,len(items)))

