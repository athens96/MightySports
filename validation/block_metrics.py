"""Shared scorecards. A team playing a match is one observation in every profile."""
from __future__ import annotations

import numpy as np

from common import rates
from block_inputs import check, KINDS, KEYS
import block_learning as experiment
import fifa_metrics as statistics

BLOCKS=KINDS[1:]
TRACK=("time","pass")
OPTIONS=("source","seenPlayers","seenReady","allPlayers","allReady")
METHODS=("ballZone","position","tight","ball","shape")
SOFT=("ballShare","shapeShare")
PROFILES=METHODS+SOFT


def index(kind):
    return KINDS.index(kind)


def classify(column):
    return np.where(column<35,1,np.where(column<70,2,3)).astype("i1")


def geometry(x):
    check(x.ndim==2 and x.shape[1]==len(KEYS) and np.isfinite(x).all() and
          (x[:,KEYS["players"]]>=8).all() and (x[:,KEYS["players"]]<=10).all(), "invalid shape")
    close=(x[:,KEYS["length"]]<=32)&(x[:,KEYS["behind"]]>=6)
    area=classify(x[:,KEYS["centre"]])
    return dict(ballZone=classify(x[:,KEYS["ball"]]),position=area,tight=np.where(close,area,0))


def readings(x, ball, shape):
    q=geometry(x)
    soft={}
    for k,v in (("ball",ball),("shape",shape)):
        check(v.shape==(len(x),4) and (v.sum(axis=1)==experiment.TREE).all(),"available votes only")
        q[k]=np.argmax(v,axis=1)
        soft[k+"Share"]=v.sum(axis=0)/(experiment.TREE*len(x)) if len(x) else None
    return q,soft


def mix(y):
    check(y.ndim==1 and np.all((y>=0)&(y<4)), "known defending team labels")
    return np.bincount(y,minlength=4)


def vector(v):
    if v is None:return [None]*4
    check(len(v)==4 and abs(sum(v)-1)<1e-6,"four phase fractions")
    return [float(x)for x in v]


def counts(v):
    return [int(x) for x in v]


def summaries(x,ball,shape):
    calls,shares=readings(x,ball,shape)
    for k,v in calls.items():
        shares[k]=mix(v)/len(v) if len(v) else None
    return calls,{k:vector(shares[k])for k in PROFILES}


def matrix(y,pred):
    check(len(y)==len(pred) and (pred>=0).all() and (pred<4).all(),"matrix size")
    return np.bincount(4*y.astype(int)+pred,minlength=16).reshape(4,4).tolist()


def performance(full,grid):
    total=np.asarray(grid,dtype=np.int64)
    hold=np.asarray(full,dtype=np.int64)-total.sum(axis=1)
    check(total.shape==(4,4) and (hold>=0).all(), "unsupported cells")
    rows={}
    for i,kind in enumerate(KINDS):
        tp=int(total[i,i])
        pred=int(total[:,i].sum())
        ref=int(total[i].sum())
        rows[kind]=dict(comparable=rates(tp,pred,ref),all=rates(tp,pred,int(full[i])),held=int(hold[i]))
    return dict(matrix=total.tolist(),results=rows,n=int(total.sum()),right=int(np.trace(total)),
                held=int(hold.sum()),all=int(sum(full)))


def score(triples):
    """Fractions on [0,1]. Retain missing team-games in the order denominator accounting."""
    pairs=[dict(game=k,truth=t,value=p)for k,t,p in triples if t is not None]
    valid=[r for r in pairs if r["value"] is not None]
    x=[r["truth"]for r in valid]
    y=[r["value"]for r in valid]
    check(len(pairs)<=len(triples) and all(0<=v<=1 for v in x+y),"phase share bounds")
    diff=[u-v for u,v in zip(y,x)]
    return dict(ref=len(triples),n=len(valid),target=statistics.show(statistics.mean(x)),
                estimate=statistics.show(statistics.mean(y)),bias=statistics.show(statistics.mean(diff)),
                mae=statistics.show(statistics.mean([abs(q)for q in diff])),
                rho=statistics.association(x,y),order=statistics.order(pairs))


def lists(groups, observed, fields=PROFILES):
    return {kind:{field:score([(g["game"],g[observed][i],g["shares"][field][i])for g in groups])
                  for field in fields} for i,kind in enumerate(KINDS) if i}


def flat(row):
    return {**{k:v for k,v in row.items() if k!="order"},
            **{"pair_"+k:v for k,v in row["order"].items()}}

