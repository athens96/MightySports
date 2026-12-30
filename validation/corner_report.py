"""Aggregate, game-weighted uncertainty and ranking where no game separates its own labels."""
from __future__ import annotations
from collections import defaultdict
from itertools import product
import numpy as np
from scipy.stats import rankdata

from common import OUT,HERE,ratio,rates,save,load,guard,file_hash
from corner_front import require,ARMS,TIMES,TARGETS,COUNTERS
import corner_models

TAG="corner-decisions"
OUTPUT=OUT/TAG/"report.json"
SCOPES={"test":(7,50),"val":(6,54),"review":(13,104),"game":(64,529),"teams":(64,529),"dfl":(7,57)}
SEED=628416
DRAWS=2000


def version():
    return guard(TAG,[HERE/f for f in ("corner_report.py","corner_models.py","corner_front.py","corner_learning.py",
                "CORNER_REVIEW.md","CORNER_RANKS.md","common.py","field_play.py")])


def signature(rev):
    return dict(code=rev,results=file_hash(corner_models.OUTPUT),scores=file_hash(corner_models.TARGET))


def concordance(p,y):
    yes=int(y.sum())
    pairs=yes*(len(y)-yes)
    value=float(rankdata(p)[y].sum()-yes*(yes+1)/2)if pairs else 0.
    require(0<=value<=pairs,"AUC counted pairs")
    return value,pairs


def interval(x,parts,numbers):
    groups=np.add.reduceat(x,parts[:-1])
    sizes=np.diff(parts)
    selected=groups[numbers].sum(axis=1)/sizes[numbers].sum(axis=1)
    return [round(float(v),7)for v in np.quantile(selected,[.025,.975])]


def alarm(mask,y):
    return rates(int((mask&y).sum()),int(mask.sum()),int(y.sum()))


def mean(arr):
    return round(float(np.mean(arr)),7)


def scores(groups,steps,arm,y,base,random):
    p=np.concatenate([row["scores"][arm]["pred"]for row in groups])
    level=np.asarray([row["scores"][arm]["threshold"]for row in groups])
    require(np.isfinite(p).all()and ((0<p)&(p<1)).all()and np.isfinite(level).all(),"prediction range")
    alarms=p>np.repeat(level,np.diff(steps))
    raw=concordance(p,y)
    pairs=wins=usable=0
    shifted=np.empty_like(p)
    for a,b in zip(steps[:-1],steps[1:],strict=True):
        w,n=concordance(p[a:b],y[a:b])
        usable+=int(n>0)
        wins+=w
        pairs+=n
        shifted[a:b]=np.roll(p[a:b],-1)
    loss=(y-p)**2
    old=(y-base)**2
    rot=(y-shifted)**2
    gain=old-loss
    if arm=="constant":
        require((not pairs or wins==pairs/2)and not alarms.any()and np.all(gain==0),"no within-game ordering")
    return dict(n=len(y),probability=mean(p),mae=mean(abs(y-p)),correct=int(((p>=.5)==y).sum()),
        loss=mean(loss),gain=mean(gain),range=interval(gain,steps,random),
        ranking=ratio(*raw),local=ratio(wins,pairs),pairs=pairs,compared=usable,
        shifted=mean(rot),delta=mean(rot-loss),rotation=interval(rot-loss,steps,random),rotatedAUC=ratio(*concordance(shifted,y)),
        cutLow=float(level.min()),cutHigh=float(level.max()),alerts=alarm(alarms,y),half=alarm(p>=.5,y))


def summary(groups,scope,offset,target):
    groups=sorted(groups,key=lambda z:z["game"])
    steps=np.r_[0,np.cumsum([len(z["y"])for z in groups])]
    require((len(groups),steps[-1])==SCOPES[scope]and len(groups)==len(set(r["game"]for r in groups)),
            "unique test matches at each time")
    z=np.concatenate([e["diagnostics"]for e in groups])
    y=np.concatenate([e["y"]for e in groups]).astype(bool)
    p=np.concatenate([e["scores"]["constant"]["pred"]for e in groups])
    rng=np.random.default_rng(SEED+list(SCOPES).index(scope))
    matrix=rng.integers(len(groups),size=(DRAWS,len(groups)))
    records={k:scores(groups,steps,k,y,p,matrix)for k in ARMS}
    counts={k:int(v)for k,v in zip(COUNTERS,z.sum(axis=0),strict=True)}
    inputs={}
    for tag in ("ball","advanced","waiting","approaching","twoClose","side"):
        mask=z[:,COUNTERS.index(tag)].astype(bool)
        inputs[tag]=dict(total=int(mask.sum()),positive=int((y&mask).sum()))
    require(all(e["offset"]==offset and e["target"]==target for e in groups),"same endpoints")
    return dict(n=len(y),positives=int(y.sum()),games=len(groups),alert=alarm(z[:,COUNTERS.index("waiting")].astype(bool),y),
           comparisons=records,observed=counts,subsets=inputs,common=sum(e["overlap"]for e in groups),
           smallest=min(e["train"]for e in groups),largest=max(e["train"]for e in groups),
           minN=min(e["samples"]for e in groups),maxN=max(e["samples"]for e in groups))


def combine(items):
    quarry=defaultdict(list)
    for row in items:
        key=(row["target"],row["offset"])
        quarry[(row["scope"],*key)].append(row)
        if row["scope"]in ("val","test"):quarry[("review",*key)].append(row)
    output={}
    for scope,kind,when in product(SCOPES,TARGETS,TIMES):
        entries=quarry[(scope,kind,when)]
        slot=output.setdefault(scope,{}).setdefault(kind,{})
        slot[str(when)]=summary(entries,scope,when,kind)
    for scope,row in output.items():
        for k in TARGETS:
            require(len({z["positives"]for z in row[k].values()})==1,"same label coverage")
            for val in row[k].values():
                if scope=="teams":require(val["common"]==0,"disjoint opponents")
        for t in row["short"]:
            require(row["short"][t]["observed"]==row["shot"][t]["observed"],"same views")
            require(row["short"][t]["alert"]["pred"]==row["short"][t]["observed"]["waiting"],"heuristic")
    return output


def read(rev):
    q=load(OUTPUT)
    require(q["signature"]==signature(rev)and set(q["data"])==set(SCOPES),"unchanged model results")
    return q["data"]


def run():
    rev=version()
    if not OUTPUT.exists():
        items=corner_models.read(corner_models.version())
        sig=signature(rev)
        stats=combine(items)
        require(rev==version()and sig==signature(rev),"same summary sources")
        save(OUTPUT,dict(signature=sig,data=stats))
    q=read(rev)
    for name in SCOPES:
        for k in TARGETS:
            z=q[name][k]["-1000"]["comparisons"]["movement"]
            print(name,k,z["loss"],z["range"],z["local"],z["alerts"]["tp"],z["alerts"]["pred"])


if __name__=="__main__":run()

