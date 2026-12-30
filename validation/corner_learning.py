"""Fixed, regularised comparisons. Deliberately no feature or time selection by score."""
from __future__ import annotations
from dataclasses import dataclass

import numpy as np
from scipy.special import expit

from corner_front import require,columns,ARMS,TIMES,TARGETS,COUNTERS
from corner_samples import get,inputs,version


@dataclass
class Data:
    names: list
    teams: list
    edition: np.ndarray
    row_game: np.ndarray
    keys: list
    x: np.ndarray
    valid: np.ndarray
    y: np.ndarray
    diagnostic: np.ndarray


def assemble(games):
    codes=[g["game"]for g in games]
    slots=np.array([i for i,g in enumerate(games)for e in g["rows"]])
    rows=[e for g in games for e in g["rows"]]
    ids=[r["key"]for r in rows]
    require(len(codes)==len(set(codes))and len(ids)==len(set(ids)),"independent game and event slots")
    y=np.asarray([[e["targets"][name]for name in TARGETS]for e in rows],dtype=float)
    seen=np.asarray([[v is not None for v in r["inputs"]]for r in rows])
    x=np.asarray([[v if v is not None else[0.]*columns("full")for v in r["inputs"]]for r in rows])
    diagnosis=np.asarray([[[q[k]for k in COUNTERS]for q in r["diagnostics"]]for r in rows])
    require(x.shape==(len(ids),len(TIMES),columns("full"))and np.isfinite(x).all()and np.isin(y,[0,1]).all()
            and np.array_equal(seen,diagnosis[:,:,COUNTERS.index("usable")]),"feature completeness")
    return Data(codes,[set(g["teams"])for g in games],np.asarray([g["split"]for g in games]),slots,ids,x,seen,y,diagnosis)


def read():
    rev=version()
    data=assemble([get(k,g,r,rev)for k,g,r in inputs()])
    require(len(data.names)==71 and len(data.keys)==586 and
            np.array_equal(np.bincount(data.row_game)>0,np.ones(71,dtype=bool)),"complete observations")
    return data


def folds(data):
    internal=np.flatnonzero(data.edition!="dfl")
    for name in ("val","test","dfl"):
        yield ("original",np.flatnonzero(data.edition=="train"),np.flatnonzero(data.edition==name))
    for i in internal:
        yield ("game",internal[internal!=i],np.array([i]))
        left=[k for k in internal if data.teams[i].isdisjoint(data.teams[k])]
        yield ("teams",np.array(left),np.array([i]))


def transform(x,centre,scale):
    a=np.clip((x-centre)/scale,-4.,4.)
    return np.c_[np.ones(len(a)),a]


def train(x,y):
    require(len(x)==len(y)and len(x)>0 and 0<y.sum()<len(y),"both outcomes in learning")
    centre=x.mean(axis=0)
    scale=x.std(axis=0)
    scale[scale<1e-7]=1.
    z=transform(x,centre,scale)
    reg=np.full(z.shape[1],16.);reg[0]=0.
    beta=np.zeros(z.shape[1])
    beta[0]=np.log(y.sum()/(len(y)-y.sum()))
    def loss(b):
        t=z@b
        return (np.logaddexp(0.,t)-y*t).sum()+.5*float(reg@(b*b))
    for _ in range(50):
        p=expit(z@beta)
        gradient=z.T@(p-y)+reg*beta
        if np.max(np.abs(gradient))<1.e-6:break
        w=p*(1-p)
        delta=np.linalg.solve(z.T@(w[:,None]*z)+np.diag(reg),gradient)
        before=loss(beta)
        step=1.
        while loss(beta-step*delta)>before+1.e-12:
            step*=.5
            require(step>1.e-6,"finite update")
        beta-=step*delta
    else:raise RuntimeError("corner model convergence")
    require(np.isfinite(beta).all(),"finite corner parameters")
    return centre,scale,beta


def predict(data,train_ids,test_ids,tick,key,arm):
    require(len(train_ids)>0 and len(test_ids)>0 and not np.intersect1d(train_ids,test_ids).size,"different rows")
    y=data.y[:,key]
    base=np.mean(y[train_ids])
    count=columns(arm)
    if not count:return np.full(len(test_ids),base),float(base)
    seen=data.valid[:,tick]
    keep=train_ids[seen[train_ids]]
    values=data.x[:,tick,:count]
    centre,scale,beta=train(values[keep],y[keep])
    def apply(ids):
        return np.where(seen[ids],expit(transform(values[ids],centre,scale)@beta),base)
    cutoff=np.quantile(apply(train_ids),.8)
    return apply(test_ids),float(cutoff)


def evaluate(data,training,testing,label):
    require(not np.intersect1d(training,testing).size,"different games")
    keep=np.flatnonzero(np.isin(data.row_game,training))
    sample=np.flatnonzero(np.isin(data.row_game,testing))
    joined=set.union(*(data.teams[i]for i in training))
    overlap=sum(len(data.teams[i]&joined)for i in testing)
    if label=="teams":require(overlap==0,"untouched pair of teams")
    groups=data.row_game[sample]
    u=[]
    for i,key in enumerate(TARGETS):
        for j,offset in enumerate(TIMES):
            selected={}
            for arm in ARMS:
                p,cut=predict(data,keep,sample,j,i,arm)
                selected[arm]=dict(p=p,limit=cut)
            for m in testing:
                pos=np.flatnonzero(groups==m)
                u.append(dict(game=data.names[m],scope=data.edition[m]if label=="original"else label,
                   target=key,offset=offset,train=len(training),samples=len(keep),overlap=len(data.teams[m]&joined),
                   diagnostics=data.diagnostic[sample[pos],j].tolist(),y=data.y[sample[pos],i].astype(int).tolist(),
                   scores={arm:dict(pred=q["p"][pos].tolist(),threshold=q["limit"])for arm,q in selected.items()}))
    return u

