"""Deterministic time-only matching for trajectory shots. No player ids or outcomes."""
from __future__ import annotations
from collections import defaultdict
from dataclasses import dataclass

import numpy as np

from assist_tracks import require

WINDOW=2000
SHIFT=1500


@dataclass(frozen=True)
class Pair:
    call:int
    ref:int
    raw:int
    ambiguous:bool
    other_calls:int
    other_refs:int


def match_quarter(calls,refs,offset,tolerance):
    # Longest order-preserving set of pairs, then least absolute error.
    # On exact ties retain the earliest matched items.
    if not calls or not refs:
        return []
    c=np.array([q[1]for q in calls],dtype=np.int64)
    r=np.array([q[1]for q in refs],dtype=np.int64)
    raw=c[:,None]-r
    delta=np.abs(raw-offset)
    allowed=delta<=tolerance
    count_c=allowed.sum(axis=0)
    count_r=allowed.sum(axis=1)
    # A Fenwick tree over reference order: only sparse, admissible edges need evaluation.
    tree=[None]*(len(refs)+1)
    paths=[]
    def better(left,right):
        if left is None:return right
        if right is None:return left
        return left if left[:3]>=right[:3]else right
    def prefix(j):
        value=None
        while j>0:
            value=better(value,tree[j])
            j-=j&-j
        return value
    for i in np.flatnonzero(allowed.any(axis=1)):
        # Pending updates prevent pairing this call twice and retain earliest ties.
        pending=[]
        for j in np.flatnonzero(allowed[i]):
            u,v=int(i),int(j)
            prev=prefix(v)
            n,score=(prev[0],prev[1])if prev else(0,0)
            idx=len(paths)
            paths.append((u,v,prev))
            val=(n+1,score-int(delta[u,v]),-idx,idx)
            pending.append((v+1,val))
        for k,val in pending:
            while k<len(tree):
                tree[k]=better(tree[k],val)
                k+=k&-k
    x=prefix(len(refs))
    found=[]
    while x:
        i,j,x=paths[x[3]]
        others=int(count_c[j])-1,int(count_r[i])-1
        found.append(Pair(calls[i][0],refs[j][0],int(raw[i,j]),bool(sum(others)),*others))
    return found[::-1]


def align(calls,refs,offset=SHIFT,tolerance=WINDOW):
    c,r=defaultdict(list),defaultdict(list)
    for i,q in enumerate(calls):
        c[q["quarter"]].append((i,q["clock"]))
    for j,g in enumerate(refs):
        r[g["quarter"]].append((j,g["clock"]))
    pairs=[]
    for q in sorted(set(c)&set(r)):
        pairs.extend(match_quarter(c[q],r[q],offset,tolerance))
    require(len(set(p.call for p in pairs))==len(set(p.ref for p in pairs))==len(pairs),"one-to-one clock")
    require(all(abs(p.raw-offset)<=tolerance for p in pairs),"time tolerance")
    return pairs

