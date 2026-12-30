"""Compare the two desk verdicts in the same period, match, team and local geometry."""
from __future__ import annotations

from collections import Counter, defaultdict
from pathlib import Path
import math

import numpy as np

from common import CACHE,HERE,OUT,guard,save,load,file_hash
import press_windows as inputs

TAG="press-results"
KINDS=("press","close","support")
VIEWS=("all","first","circle","made","lost","rolled")
LABELS=(*inputs.OBSERVATIONS,"quality","failed")
SEED=341537
REPEATS=2000
N=len(LABELS)


def sampled(rows):
    first=set()
    by_side=defaultdict(list)
    selections={k:[]for k in VIEWS}
    for q in rows:
        selections["all"].append((q,q))
        group=(q["period"],q["owner"],q["possession"])
        if group not in first:
            selections["first"].append((q,q))
            first.add(group)
        if q["inside"]:
            selections["circle"].append((q,q))
        selections["lost" if q["failed"] else "made"].append((q,q))
        by_side[group[:2]].append(q)
    for ordered in by_side.values():
        if len(ordered)<2:
            continue
        off=len(ordered)//2
        for i,q in enumerate(ordered):
            selections["rolled"].append((q,ordered[(i+off)%len(ordered)]))
    return selections


def cell(q):
    dist=q["near"]
    proximity=0 if dist<1 else 1 if dist<2 else 2 if dist<=3 else 3 if dist<=6 else 4
    return (q["owner"],q["zone"],q["width"],proximity,q["attack"]>7,q["defend"]>7)


def label(e):
    return (*(int(e[k]>0)for k in inputs.OBSERVATIONS),e["quality"],e["failed"])


def metric(pairs,kind):
    # Per matched cell ab/(a+b) is applied to each group's mean. Counts are kept as counts.
    field="press"if kind=="close" else kind
    hist={}
    for q,y in pairs:
        if kind=="close"and q["near"]>3:
            continue
        key=cell(q)
        if key not in hist:
            hist[key]=[[0.]*(N+1),[0.]*(N+1)]
        side=hist[key][q[field]]
        side[0]+=1
        for i,value in enumerate(label(y),1):
            side[i]+=value
    # [two raw populations · two matched populations · two weighted numerators,
    # total cells · both conditions observed · total weight]
    if not hist:
        return np.zeros(4*(N+1)+2*N+3)
    z=np.array(list(hist.values()),dtype=np.float64)
    keep=z[(z[:,0,0]>0)&(z[:,1,0]>0)]
    a,b=keep[:,0,0],keep[:,1,0]
    weight=a*b/(a+b)
    numerators=(keep[:,:,1:]*(weight[:,None]/keep[:,:,0])[:,:,None]).sum(axis=0)
    return np.concatenate([z.sum(axis=0).ravel(),keep.sum(axis=0).ravel(),numerators.ravel(),
                           np.array([len(z),len(keep),weight.sum()])])


def expose(pack):
    marked=pack[...,2*(N+1):4*(N+1)].reshape((*pack.shape[:-1],2,N+1))
    whole=pack[...,:2*(N+1)].reshape(marked.shape)
    weighted=pack[...,4*(N+1):-3].reshape((*pack.shape[:-1],2,N))
    return whole,marked,weighted,pack[...,-1]


def percentages(whole):
    counts=whole[...,0:1]
    return np.divide(whole[...,1:],counts,where=counts>0,out=np.full_like(whole[...,1:],np.nan))


def means(w,weight):
    den=np.asarray(weight)[...,None,None]
    return np.divide(w,den,where=den>0,out=np.full_like(w,np.nan))


def clean(x,digits=9):
    return round(float(x),digits) if math.isfinite(x) else None


def pair_totals(pack):
    raw,marked,w,weight=expose(pack)
    return dict(raw=[[int(t)if i!=N-1 else clean(t)for i,t in enumerate(row)]for row in raw],
                kept=[int(q[0])for q in marked],weight=clean(weight),
                cells=int(pack[-3]),shared=int(pack[-2]),
                adj=[[clean(v)for v in row]for row in means(w,weight)])


def crossed(pack):
    raw,_,num,weight=expose(pack)
    u,v=percentages(raw),means(num,weight)
    return np.stack((u[...,1,:]-u[...,0,:],v[...,1,:]-v[...,0,:]),axis=-2)


def summarize(data,samples):
    total=data.sum(axis=0)
    output=pair_totals(total)
    if len(data)<2:
        output.update(lo=None,hi=None,valid=[0,0])
    else:
        # Match clusters. One resampled set is used for every outcome and selection.
        boot=crossed(samples@data)
        bounds=np.full((2,2,N),np.nan)
        valid=np.isfinite(boot[:,:,0]).sum(axis=0).tolist()
        for i in range(2):
            good=boot[np.isfinite(boot[:,i,0]),i,:]
            if len(good)>=REPEATS*.95:
                bounds[:,i]=np.percentile(good,(2.5,97.5),axis=0)
        lo,hi=([[clean(v)for v in row]for row in m]for m in bounds)
        output.update(lo=lo,hi=hi,valid=valid)
    diffs=crossed(data)
    output.update(fixtures=int(np.sum(np.any(data[:,:2*(N+1)],axis=1))),
                  compared=int(np.sum(data[:,-1]>0)),both=int(np.isfinite(diffs[:,0,0]).sum()),
                  positive=np.sum(diffs>1e-12,axis=0).tolist(),negative=np.sum(diffs< -1e-12,axis=0).tolist())
    return output


def timing(entries):
    table={}
    for p in (0,1):
        for s in (0,1):
            subset=[q for q in entries if (q["press"],q["support"])==(p,s)]
            raw=np.asarray([label(q)for q in subset],dtype=np.float64).reshape(-1,N).sum(axis=0)
            bins={}
            for i,k in enumerate(inputs.OBSERVATIONS):
                n=5 if k in ("take","active")else 10
                by_t=Counter((q[k]-1)//1000 for q in subset if q[k])
                bins[k]=[by_t[j]for j in range(n)]
                inputs.need(sum(bins[k])==raw[i],"wrong second")
            table[f"{p}{s}"]=dict(raw=[len(subset)]+[clean(x)if i==N-2 else int(x)for i,x in enumerate(raw)],bins=bins)
    return table


def prepare(key):
    meta=load(OUT/inputs.TAG/(key+".json"))
    source=load(CACHE/inputs.TAG/(key+".json"))
    inputs.need(meta["key"]==key and source["revision"]==meta["revision"]==
                file_hash(OUT/(inputs.TAG+"-implementation.json")),"unexpected time snapshot")
    rows=source["rows"]
    inputs.need(len(rows)==meta["input"]["eligible"],"unexpected population")
    for q in rows:
        inputs.need(0<=q["quality"]<=bool(q["same"])<=bool(q["for"]) and
                    bool(q["take"])>=bool(q["active"]) and (q["press"]==0 or q["near"]<=3),"wrong time label")
    scores=sampled(rows)
    data={v:{k:metric(group,k)for k in KINDS}for v,group in scores.items()}
    for key2,x in data.items():
        inputs.need(np.allclose(x["press"][2*(N+1):-3],x["close"][2*(N+1):-3],atol=1e-9),
                    (key,key2,"no positive pressure call when distance over 3 m"))
    return dict(key=key,group=meta["group"],input=meta["input"],
                raw={k:pair_totals(data["all"][k])for k in KINDS},
                table=timing(rows)),data


def totals(games):
    counts=Counter()
    for q in games:
        counts.update(q["input"])
    table={}
    for group in ("00","01","10","11"):
        rows=[q["table"][group]for q in games]
        combined=[sum(v)for v in zip(*(q["raw"]for q in rows),strict=True)]
        combined[N-1]=clean(combined[N-1])
        bins={k:[sum(v)for v in zip(*(q["bins"][k]for q in rows),strict=True)]for k in inputs.OBSERVATIONS}
        table[group]=dict(raw=combined,bins=bins)
    inputs.need(sum(q["raw"][0]for q in table.values())==counts["eligible"],"margins")
    return dict(seen=len(games),eligible=sum(bool(q["input"]["eligible"])for q in games),input=dict(counts),table=table)


def combine(games,arrays):
    order=sorted(games)
    rng=np.random.default_rng(SEED)
    groups=["all",*sorted({q["group"]for q in games.values()})]
    outcome={}
    for name in groups:
        keys=[key for key in order if name=="all"or games[key]["group"]==name]
        slots=len(keys)
        samples=rng.multinomial(slots,np.full(slots,1/slots),size=REPEATS).astype(np.float64)
        facts=totals([games[k]for k in keys])
        summaries={}
        for view in VIEWS:
            summaries[view]={}
            for kind in KINDS:
                data=np.array([arrays[k][view][kind]for k in keys])
                result=summarize(data,samples)
                if view=="all" and kind=="press":
                    inputs.need(sum(a[0]for a in result["raw"])==facts["input"]["eligible"],"eligibility")
                summaries[view][kind]=result
        outcome[name]=dict(**facts,results=summaries)
    return outcome


def run():
    revision=guard(TAG,[Path(__file__),HERE/"press_windows.py",HERE/"PRESS_OUTCOMES.md"])
    keys=load(OUT/"snapshot-completion.json")["included"]
    games={}
    arrays={}
    for i,key in enumerate(keys,1):
        games[key],arrays[key]=prepare(key)
        if i%50==0:
            print(i,len(keys),flush=True)
    groups=combine(games,arrays)
    inputs.need(len(groups)==13 and groups["all"]["input"]["assessed"]==322028,"match groups")
    for g in games.values():
        del g["table"]
    result=dict(revision=revision,labels=LABELS,repeats=REPEATS,groups=groups,games=list(games.values()))
    save(OUT/TAG/"summary.json",result)
    print(groups["all"]["input"],flush=True)


if __name__=="__main__":
    run()

