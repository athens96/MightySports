"""Select thresholds on exactly 100 calibration games. Pair once per attempt policy."""
from __future__ import annotations
from fractions import Fraction

import numpy as np

from common import OUT,HERE,guard,file_hash,load,save,rates
from assist_tracks import require
import arc_data as data
import arc_pairs as pairs
import assist_refs as refs
import arc_model as model

TAG="arc-selection"
RESULT=OUT/(TAG+".json")


def version():
    return guard(TAG,[HERE/f for f in ("arc_tune.py","arc_model.py","ARC_SETTINGS.md",
                                      "arc_pairs.py","ARC_PROTOCOL.md")])


def limits(method):
    if method=="radius":
        return list(range(50,401,25)),list(range(20,141,10))
    return list(range(20,91,5)),list(range(20,81,5))


def scores(calls,votes,method):
    if method=="radius":
        r=np.array([q["radius"] for q in calls],dtype=float)
        return r,r
    v=np.array(votes[method],dtype=int).reshape((-1,3))
    total=v.sum(axis=1)
    require(np.all(total==model.TREES) and (v>=0).all(),"tree counts")
    n=v[:,1]+v[:,2]
    return n/total,v[:,2]/np.maximum(1,n)


def condition(method,value,threshold):
    return value<=threshold/100 if method=="radius"else value>=threshold/100


def filtered(raw,votes,method,selected):
    a,m=scores(raw,votes,method)
    use=condition(method,a,selected["attempt"])
    success=condition(method,m,selected["make"])
    return [dict(raw[i],positive=bool(success[i]))for i in np.flatnonzero(use)]


def audit(games,method):
    tries,makes=limits(method)
    grid=np.zeros((len(tries),len(makes),6),dtype=np.int64)
    for key,raw,votes,goals in games:
        a,m=scores(raw,votes,method)
        n=sum(g["success"]for g in goals)
        successful=condition(method,m[None,:],np.array(makes)[:,None])
        for i,cut in enumerate(tries):
            idx=np.flatnonzero(condition(method,a,cut))
            picked=[raw[w]for w in idx]
            matching=pairs.align(picked,goals)
            good=[idx[p.call]for p in matching if goals[p.ref]["success"]]
            grid[i,:,0]+=len(matching)
            grid[i,:,1]+=len(picked)
            grid[i,:,2]+=len(goals)
            grid[i,:,3]+=successful[:,good].sum(axis=1)
            grid[i,:,4]+=successful[:,idx].sum(axis=1)
            grid[i,:,5]+=n
    result=[]
    for i,cut in enumerate(tries):
        for j,threshold in enumerate(makes):
            if method=="radius"and threshold>cut:continue
            t,p,g,s,q,h=map(int,grid[i,j])
            result.append(dict(attempt=cut,make=threshold,shots=rates(t,p,g),scored=rates(s,q,h)))
    return result


def criterion(row):
    def f(a):
        return Fraction(2*a["tp"],a["pred"]+a["ref"])
    attempt,success=f(row["shots"]),f(row["scored"])
    return (attempt+success,success,attempt,-row["shots"]["pred"],-row["scored"]["pred"])


def read():
    row=load(RESULT)
    require(row["code"]==version()and row["model"]==file_hash(model.LEARN)
            and row["games"]==[k for k,g in data.groups().items()if g=="tune"]
            and all(max(row["grid"][m],key=criterion)==row["chosen"][m] for m in model.METHODS),
            "threshold integrity")
    return row


def run():
    code=version()
    trees=model.version()
    label=refs.version()
    fitted=model.read(trees)
    digest=file_hash(model.LEARN)
    games=[]
    for key,g in data.groups().items():
        if g!="tune":continue
        raw,votes=model.predictions(key,trees,digest)
        require(key not in fitted["games"] and raw["group"]=="tune","threshold overlap")
        goals=refs.read(key,label)["goals"]
        games.append((key,raw["rows"],votes,goals))
    require(len(games)==100,"calibration games")
    results={}
    choice={}
    for method in model.METHODS:
        grid=audit(games,method)
        results[method]=grid
        choice[method]=max(grid,key=criterion)
        print(method,choice[method],flush=True)
    doc=dict(code=code,model=digest,games=[g[0]for g in games],grid=results,chosen=choice)
    if RESULT.exists():
        require(read()==doc,"changed operating point")
    else:
        save(RESULT,doc)


if __name__=="__main__":
    run()

