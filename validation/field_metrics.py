"""Evaluate the ground positions sent to the virtual field at withheld timestamps."""
from __future__ import annotations

from collections import Counter
import numpy as np
from common import ratio, rates
import field_play as player
from field_play import require

ARMS=("hold","straight",*player.ARMS,"fixed")
SCOPES=("input","between","common","fast","quiet","turn")
TARGETS=("person","ball")
PAIRS=(("review","linear"),("review","straight"),("review","hold"),("buffer","edge"),
       ("review","buffer"),("edge","hold"),("straight","linear"),("fixed","linear"),("fixed","straight"),("review","fixed"))
LIMIT=10001
COUNTS=("reference","shown","covered","stable","weak","held","bridged","outside","untracked","outsideInput",
        "at25","at50","at100","at200","beyond","sumMM")
JUMPS=("adjacent","both","appeared","vanished","moving","movingBoth","frozen","over","residualMM","stale")
BINS=("sumLeft","sumRight","n","nearer","farther","equal")


def valid(x):
    return np.isfinite(x).all(axis=-1) & (x[...,0]>=0) & (x[...,0]<=105) & (x[...,1]>=0) & (x[...,1]<=68)


def length(a):
    return np.sqrt(np.square(a[...,0])+np.square(a[...,1]))


def bracket(t,hz):
    ix=player.select(t,hz)
    slot=np.arange(len(ix),dtype=np.int32)
    s=slot[np.searchsorted(ix,np.arange(len(t)),side="right")-1]
    a,b=ix[s],ix[np.minimum(s+1,len(ix)-1)]
    return ix,a,b


def clock_info(t,hz):
    selected,a,b=bracket(t,hz)
    visible=a==np.arange(len(t))
    common=~np.isin(np.arange(len(t)),player.select(t,10))
    require(not (visible&common).any(),"5 Hz is a subset of 10 Hz")
    span=t[b]-t[a]
    raw=np.diff(t[selected])
    border=np.isclose(raw,.12,rtol=0,atol=1.e-8)
    refused=raw>1.2/hz
    rejected=(~visible)&(span>1.2/hz)
    require(not (refused&~border).any(),"interval longer than 3 frames")
    return dict(frames=len(t),input=len(selected),between=int((~visible).sum()),common=int(common.sum()),
                edges=len(raw),border=int(border.sum()),rejected=int(refused.sum()),missed=int(rejected.sum()),
                terminal=int(((a==b)&~visible).sum())),a,b,visible,common,rejected


def references(x,delta):
    known=valid(x)
    motion=np.zeros(known.shape)
    adjacent=np.zeros_like(known)
    motion[1:]=length(np.diff(x,axis=0))
    adjacent[1:]=known[1:]&known[:-1]
    speed=motion*25.
    fast=adjacent&(speed>=delta)
    quiet=adjacent&(speed<1.)
    eligible=np.zeros_like(known)
    cosine=np.full(known.shape,2.)
    if len(x)>=7:
        past=x[3:-3]-x[:-6]
        after=x[6:]-x[3:-3]
        u,v=length(past),length(after)
        window=np.logical_and.reduce([known[n:n+len(x)-6]for n in range(7)])
        least=.3 if delta==12 else .1
        use=(u>=least)&(v>=least)&window
        prod=np.sum(past*after,axis=-1)
        visible=np.divide(prod,u*v,out=np.zeros_like(u),where=use)
        inner=cosine[3:-3]
        inner[use]=np.clip(visible[use],-1.,1.)
        eligible[3:-3]=use
    return dict(known=known,adjacent=adjacent,fast=fast,quiet=quiet,turn=eligible&(cosine<=np.cos(np.pi/4)),
                cosine=cosine,eligible=eligible)


def selectors(ref,visible,common):
    return dict(input=visible[:,None],between=~visible[:,None],common=common[:,None],
                **{k:(~visible[:,None])&ref[k]for k in ("fast","quiet","turn")})


def standard(source,t,a,b):
    # Use only the two selected samples. Do not bridge missing starts.
    x=source[a]
    future=source[b]
    exists=np.isfinite(x[...,0])
    raw=np.zeros((*x.shape[:-1],4),dtype=np.float32)
    raw[...,:2]=np.where(exists[...,None],x,0.)
    raw[...,2]=exists
    straight=raw.copy()
    ratio=np.divide(t-t[a],t[b]-t[a],out=np.zeros(len(t)),where=b!=a)
    good=exists&np.isfinite(future[...,0])
    straight[...,:2]=np.where(good[...,None],x+ratio[:,None,None]*(future-x),raw[...,:2])
    return raw,straight


def distances(x,ref,p):
    q=p[...,:2].astype("f8")
    alpha=p[...,2]
    present=alpha>0
    flags=p[...,3].astype("u1")
    covered=present&ref["known"]
    err=length(x-q)
    require(np.isfinite(err[covered]).all(),"distance to valid reference")
    return dict(positions=q,outside=~valid(q),display=present,covered=covered,flags=flags,error=err,alpha=alpha)


def placement(x,ref,spec,mask):
    known=ref["known"]
    both=spec["covered"]&mask
    d=spec["error"][both]
    show=mask&spec["display"]
    flags=spec["flags"][both]
    alpha=spec["alpha"][both]
    out=dict(reference=int((known&mask).sum()),shown=int(show.sum()),covered=len(d),
        stable=int((alpha>=.5).sum()),weak=int((alpha<.5).sum()),held=int((flags&1!=0).sum()),
        bridged=int((flags&2!=0).sum()),outside=int((both&spec["outside"]).sum()),
        untracked=int((show&~np.isfinite(x[...,0])).sum()),outsideInput=int((show&~known&np.isfinite(x[...,0])).sum()),
        at25=int((d<=.25).sum()),at50=int((d<=.5).sum()),at100=int((d<=1.).sum()),
        at200=int((d<=2.).sum()),beyond=int((d>2.).sum()),sumMM=float(d.sum()*1000))
    require(tuple(out)==COUNTS and out["shown"]==out["covered"]+out["untracked"]+out["outsideInput"] and
        out["at200"]+out["beyond"]==out["stable"]+out["weak"]==out["covered"]<=out["reference"],"placement totals")
    bins=np.bincount(np.minimum(np.rint(d*1000),LIMIT).astype("i4"),minlength=LIMIT+1)
    return out,bins


def score_placement(t,bins):
    n=t["covered"]
    require(int(bins.sum())==n and bins.shape==(LIMIT+1,),"quantiles on same population")
    cumul=np.cumsum(bins)
    def percentile(part):
        if not n:return None
        index=int(np.searchsorted(cumul,n*part))
        require(index<=LIMIT-1,"quantile in overflow")
        return index/1000
    return {**t,"coverage":ratio(n,t["reference"]),"hitRate":ratio(t["at100"],t["reference"]),
            "mae":ratio(t["sumMM"],1000*n),"median":percentile(.5),"p90":percentile(.9)}


def movement(x,ref,spec):
    q=spec["positions"]
    show=spec["display"]
    adjacency=ref["adjacent"][1:]
    moving=ref["fast"][1:]
    match=adjacency&show[1:]&show[:-1]
    seen=moving&match
    raw=np.diff(x,axis=0)
    disp=np.diff(q,axis=0)
    residual=length(disp-raw)
    speed=length(disp)
    counts=dict(adjacent=int(adjacency.sum()),both=int(match.sum()),
        appeared=int((adjacency&show[1:]&~show[:-1]).sum()),vanished=int((adjacency&~show[1:]&show[:-1]).sum()),
        moving=int(moving.sum()),movingBoth=int(seen.sum()),frozen=int((seen&(speed<=.001)).sum()),
        over=int((match&(residual>1)).sum()),residualMM=float(residual[match].sum()*1000),
        stale=int((match&(speed<=.001)).sum()))
    require(tuple(counts)==JUMPS and counts["both"]+counts["appeared"]+counts["vanished"]<=counts["adjacent"]
            and counts["frozen"]<=counts["movingBoth"]<=counts["moving"],"movement totals")
    return counts


def continuous(d):
    return {**d,"freezeRate":ratio(d["frozen"],d["movingBoth"]),
        "switchRate":ratio(d["appeared"]+d["vanished"],d["adjacent"]),
        "mean":ratio(d["residualMM"],d["both"]*1000),"large":ratio(d["over"],d["both"])}


def compare(left,right,mask):
    good=left["covered"]&right["covered"]&mask
    a,b=left["error"][good],right["error"][good]
    x,y=int((a+.001<b).sum()),int((b+.001<a).sum())
    return dict(sumLeft=float(a.sum()),sumRight=float(b.sum()),n=len(a),nearer=x,farther=y,equal=len(a)-x-y)


def comparison(q):
    require(q["nearer"]+q["farther"]+q["equal"]==q["n"],"pair accounting")
    return {**q,"left":ratio(q["sumLeft"],q["n"]),"right":ratio(q["sumRight"],q["n"]),
            "delta":ratio(q["sumLeft"]-q["sumRight"],q["n"])}


def nearest(x,present):
    possible=valid(x)&present
    good=possible[:,0]&(possible[:,1:].sum(axis=1)>=2)
    delta=x[:,1:]-x[:,:1]
    d=np.where(possible[:,1:],length(delta),np.inf)
    i=np.argmin(d,axis=1)
    wins=np.partition(d,1,axis=1)
    calls=good&(wins[:,0]<=1.8)&(wins[:,1]>=wins[:,0]+.25)
    return np.where(calls,i+1,0)


def contacts(truth,estimate,selected):
    both=selected&(truth>0)&(estimate>0)
    tp=int((both&(truth==estimate)).sum())
    return dict(tp=tp,pred=int((selected&(estimate>0)).sum()),ref=int((selected&(truth>0)).sum()),
          other=int((both&(truth!=estimate)).sum()),n=int(selected.sum()))


def agreement(q):
    z=rates(q["tp"],q["pred"],q["ref"])
    require(q["other"]<=min(z["fn"],z["fp"]) and max(z["pred"],z["ref"])<=q["n"],"nearby counts")
    return dict(**z,n=q["n"],other=q["other"],held=z["fn"]-q["other"],extra=z["fp"]-q["other"])
