"""Train the retention checks on other clubs, then freeze decisions before review."""
from __future__ import annotations

import numpy as np
from scipy.special import expit

from common import CACHE,HERE,OUT,file_hash,guard,load,save
from cover_points import PRESENT,VARIABLES,RATES,LIMIT,EPS
import cover_replay as domestic
import euro_replay as europe


TAG="cover-model"
STORE=CACHE/TAG
LEVELS=(70,80,90,95)
MODELS={"current":PRESENT,"memory":VARIABLES}
RULES=("native","n7","n8","n9","n10","lower12","lower8","upper12","upper8",
       *(m+str(level) for m in MODELS for level in LEVELS))
PENALTY=1.


def training_set(dataset,key):
    """Exclude all fixtures involving either evaluation club, including the reverse tie."""
    clubs=set(dataset[key]["clubs"])
    if len(clubs)!=2:
        raise ValueError("expected two clubs")
    return [k for k,r in sorted(dataset.items()) if clubs.isdisjoint(r["clubs"])]


def values(data,names):
    return np.array([[r[k] for k in names]for r in data],dtype=float).reshape(-1,len(names))


def train(examples,y,names):
    # Convex, L2-regularised logistic regression with an unpenalised intercept.
    x=values(examples,names)
    if len(x)!=len(y) or not np.isfinite(x).all() or set(y)!={0,1}:
        raise ValueError("invalid training split")
    center=x.mean(axis=0)
    scale=x.std(axis=0)
    scale[scale<1e-8]=1.
    design=np.column_stack((np.ones(len(x)),(x-center)/scale))
    penalty=np.diag([0.]+[PENALTY]*len(names))
    w=np.zeros(design.shape[1])
    for _ in range(60):
        prob=expit(design@w)
        hessian=design.T@((prob*(1-prob))[:,None]*design)+penalty
        gradient=design.T@(prob-y)+penalty@w
        if np.max(np.abs(gradient))<1e-7:
            break
        w-=np.linalg.solve(hessian,gradient)
    else:
        raise ValueError("model did not converge")
    return dict(fields=list(names),center=center.tolist(),scale=scale.tolist(),weights=w.tolist())


def infer(model,examples):
    x=(values(examples,model["fields"])-model["center"])/model["scale"]
    w=np.array(model["weights"])
    out=expit(x@w[1:]+w[0])
    if not np.isfinite(out).all():
        raise ValueError("nonfinite risk")
    return np.round(out,8).tolist()


def retained(x,p):
    result=["native"]
    for n in (7,8,9,10):
        if x["players"]>=n:
            result.append("n"+str(n))
    for v in ("12","8"):
        if x["low"+v]<=LIMIT+EPS:
            result.append("lower"+v)
            if x["ten"]==1 and x["high"+v]<=LIMIT+EPS:
                result.append("upper"+v)
    for model in MODELS:
        result.extend(model+str(k)for k in LEVELS if p[model]>=k/100)
    return result


def training_data(dataset,rate,key):
    labels=load(CACHE/"plan-scored"/str(rate)/(key+".json"))["compact"]
    inputs={(h,t,s):f for h,t,s,call,f in dataset[key]["records"]if call=="met"}
    return [(inputs[q["scene"],q["t"],q["side"]],int(q["should"])) for q in labels
            if q["status"]=="met"]


def fit(train_keys,examples):
    rows=[r for k in train_keys for r in examples[k]]
    x,y=zip(*rows,strict=True)
    return dict(train=train_keys,total=len(rows),positive=sum(y),
                models={m:train(x,np.array(y,float),names) for m,names in MODELS.items()})


def decisions(records,model):
    cases=[r for r in records if r[3]=="met"]
    xs=[r[4] for r in cases]
    scores={name:infer(part,xs)for name,part in model["models"].items()}
    calls=[]
    for i,(h,t,s,status,x)in enumerate(cases):
        p={name:items[i]for name,items in scores.items()}
        calls.append([h,t,s,p,retained(x,p)])
    return calls


def read_domestic(rate):
    data={}
    for key in domestic.keys():
        path=domestic.FOLDER/str(rate)/(key+".json")
        if file_hash(path)!=load(OUT/domestic.TAG/str(rate)/(key+".json"))["records"]:
            raise ValueError("different domestic decisions")
        data[key]=load(path)
    if len(data)!=20:
        raise ValueError("incomplete league")
    return data


def freeze(rate):
    dataset=read_domestic(rate)
    examples={k:training_data(dataset,rate,k)for k in dataset}
    result={}
    for key,d in dataset.items():
        train_keys=training_set(dataset,key)
        model=fit(train_keys,examples)
        result[key]=(model,decisions(d["records"],model))
    final=fit(sorted(dataset),examples)
    for key in europe.games():
        path=europe.FOLDER/str(rate)/(key+".json")
        if file_hash(path)!=load(OUT/europe.TAG/(key+".json"))["files"][str(rate)]:
            raise ValueError("different European replay")
        result[key]=(final,decisions(load(path)["visible"],final))
    return result


def main():
    code=guard(TAG,[HERE/f for f in ("COVER_CHECK.md","EURO_VISIBILITY.md","cover_fit.py","cover_points.py",
                                      "cover_replay.py","euro_replay.py","score_plans.py")])
    for rate in RATES:
        results=freeze(rate)
        for key,(model,decisions_) in results.items():
            path=STORE/str(rate)/(key+".json")
            data=dict(code=code,model=model,calls=decisions_)
            if path.exists() and data!=load(path):
                raise ValueError("model differs")
            save(path,data)
        print(rate,len(results),sum(len(d) for m,d in results.values()),flush=True)


if __name__=="__main__":
    main()

