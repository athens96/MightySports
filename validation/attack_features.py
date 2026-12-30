"""Streaming-equivalent team features made without reading phase or event annotations."""
from __future__ import annotations

import argparse
import time
import numpy as np

from common import CACHE,HERE,OUT,file_hash,guard,load,save
from feeds import BASE,games,source

TAG="attack-views"
VIEWS=("seen","all")
ARMS=("context","ball","filled")
SIDES=("H","A")
EPS=1.e-6
CONTACT=1.8
SPAN=80


def version():
    return guard(TAG,[HERE/k for k in ("ATTACK_LAB.md","attack_features.py","feeds.py")])


def keys():
    return [k for k in games() if source(k)=="skill"]


def clubs():
    pairs={}
    for key in keys():
        teams=load(BASE/(key+".json"))["sides"]
        if sorted(teams.values())!=["A","H"]:
            raise ValueError("unknown roster")
        pairs[key]=tuple(sorted(int(j) for j in teams))
    return pairs


def before(x,n,fill=0):
    if n<1:
        raise ValueError("use strictly previous history")
    out=np.full_like(x,fill)
    out[n:]=x[:-n]
    return out


def trail(x,w):
    # w recent samples, including the current one.
    total=np.cumsum(x,dtype=np.float64)
    return total-before(total,w)


def last(mask):
    return np.maximum.accumulate(np.where(mask,np.arange(len(mask)),-1000))


def recent(i,active):
    t=last(active)
    return np.maximum(t,0),i-t


def put(mapping,name,values,keep=True,other=0.):
    if name in mapping:
        raise ValueError(name)
    v=np.where(keep,values,other)
    if not np.isfinite(v).all():
        raise ValueError("nonfinite feature "+name)
    mapping[name]=v


def path(data):
    # All coordinates passed here have already been oriented to +x.
    n=len(data)
    now=np.arange(n)
    ball=data[:,0]
    seen=np.all(np.isfinite(ball),axis=1)&np.all((ball>=[0,0])&(ball<=[105,68]),axis=1)
    actual=np.where(seen[:,None],ball,0.)
    b_ix,ago=recent(now,seen)
    usable=ago<=5
    pos=np.where(usable[:,None],actual[b_ix],0.)
    x,y=pos.T
    delta=actual-before(actual,1)
    valid=seen&before(seen,1)
    length=np.linalg.norm(delta,axis=1)
    jump=valid&(length>5.4+EPS)
    known=valid&~jump
    travel=np.where(known,length,0.)
    dx=np.where(known,delta[:,0],0.)
    fast=known&(dx>=1)
    last_step,lag=recent(now,known)
    spd=travel*10.
    values={}
    put(values,"ballAge",np.minimum(ago,6))
    put(values,"x",x,usable)
    put(values,"edge",np.abs(y-34),usable)
    put(values,"lane",np.minimum(x,105-x),usable)
    put(values,"speed",spd[last_step],lag<=5)
    put(values,"advance",10.*dx[last_step],lag<=5)
    put(values,"stepAge",np.minimum(lag,6))
    for w in (5,10,20,30,40,60,80):
        suff="_"+str(w)
        total=trail(travel,w)
        forward=trail(dx,w)
        span=trail(known,w)
        # The first step in the window uses t-w, never t-w-1.
        past=before(actual,w)
        originally=before(seen,w)&usable
        put(values,"continuity"+suff,span/w)
        put(values,"travel"+suff,total)
        put(values,"net"+suff,forward)
        put(values,"burst"+suff,trail(fast,w)/w)
        put(values,"progress"+suff,forward/np.maximum(total,.1))
        put(values,"offset"+suff,x-past[:,0],originally)
        put(values,"lateral"+suff,np.abs(y-past[:,1]),originally)
        put(values,"tracked"+suff,originally)
        if w in (10,30,60):
            put(values,"stationary"+suff,trail(known&(travel<.12),w))
            put(values,"jump"+suff,trail(jump,w))
    return values,usable,seen,pos


def players(xy,ball,ok,sign):
    n=len(xy)
    active=np.all(np.isfinite(xy),axis=2)&np.all((xy>=[0.,0.])&(xy<=[105.,68.]),axis=2)
    pos=np.where(active[:,:,None],xy,0.)
    x,y=pos.transpose(2,0,1)
    pop=active.sum(axis=1)
    present=pop>0
    dist=np.linalg.norm(pos-ball[:,None,:],axis=2)
    dist[~active]=200.
    nearest=np.argmin(dist,axis=1)
    minimum=dist[np.arange(n),nearest]
    dx=x-ball[:,0,None]
    width=np.where(active,y,0.).max(axis=1)-np.where(active,y,68.).min(axis=1)
    head=np.where(active,x,0.).max(axis=1)
    back=np.where(active,x,105.).min(axis=1)
    pos2=np.where(active,x,-105.)
    line=np.partition(pos2,-2,axis=1)[:,-2]
    out={}
    put(out,"players",pop)
    put(out,"centre",x.sum(axis=1)/np.maximum(1,pop),present)
    put(out,"width",width,pop>=2)
    put(out,"length",head-back,pop>=2)
    put(out,"forward",head-ball[:,0],present&ok)
    put(out,"back",ball[:,0]-back,present&ok)
    put(out,"line",line-ball[:,0],(pop>=2)&ok)
    put(out,"nearest",np.minimum(minimum,30.),present&ok,30.)
    put(out,"ahead",np.sum(active&(dx>0),axis=1),ok)
    put(out,"goalSide",np.sum(active&(dx>0)&(np.abs(y-34)<18.),axis=1),ok)
    for radius in (3.,8.,16.):
        put(out,"within"+str(int(radius)),np.sum(dist<=radius,axis=1),ok)
    for w in (5,10,20):
        old=before(active,w)
        both=old&active
        drift=(x-before(x,w))*10./w
        both&=np.abs(drift)<=13.
        count=np.sum(both,axis=1)
        put(out,"tracked"+str(w),count)
        put(out,"drift"+str(w),np.where(both,drift,0.).sum(axis=1)/np.maximum(count,1))
        put(out,"forwardRun"+str(w),np.sum(both&(drift>=4.),axis=1))
        put(out,"fallBack"+str(w),np.sum(both&(drift<=-3.),axis=1))
    return {sign+k:v for k,v in out.items()},minimum,nearest


def connection(ball,present,visible,ours,others):
    # Team-level contact cues, not handoff events. Avoid stitching
    # identities across absences. All state references expire after 8 s.
    own,tag=ours
    away,_=others
    frame=np.arange(len(ball))
    measured=visible
    us=measured&(own<=CONTACT)&(away-own>=.25)
    them=measured&(away<=CONTACT)&(own-away>=.25)
    if np.any(us&them):
        raise ValueError("contact not unique")
    _,du=recent(frame,us)
    _,da=recent(frame,them)
    t,prev=recent(frame,us|them)
    now=us[t]&(prev<=SPAN)
    # Evidence of opposite contact BEFORE the current touch.
    last_other=before(last(them),1,-1000)
    last_this=before(last(us),1,-1000)
    gap=frame-last_other
    regained=us&(last_other>last_this)&(gap<=40)
    received=us&(last_this>last_other)&(frame-last_this<=35)&(tag!=tag[np.maximum(0,last_this)])
    out={}
    put(out,"margin",np.clip(away-own,-15.,15.),present)
    for s,v in (("own",us),("rival",them)):
        point,age=recent(frame,v)
        known=age<=SPAN
        put(out,s+"Age",np.minimum(age,SPAN+1))
        put(out,s+"Spot",ball[point,0],known)
        put(out,s+"Advance",ball[:,0]-ball[point,0],known&present)
    put(out,"lastOwn",now)
    put(out,"recentTurn",da-du,(da<=SPAN)&(du<=SPAN))
    for w in (5,15,30,60):
        put(out,"ours"+str(w),trail(us,w))
        put(out,"theirs"+str(w),trail(them,w))
    for name,mask in (("change",regained),("receipt",received)):
        point,age=recent(frame,mask)
        duration=40
        # Witnesses for a change or receipt lie within another four seconds.
        available=age<=duration
        put(out,name+"Age",np.minimum(age,duration+1))
        put(out,name+"X",ball[point,0],available)
        put(out,name+"Progress",ball[:,0]-ball[point,0],available&present)
        put(out,name+"Rate",10*(ball[:,0]-ball[point,0])/np.maximum(age,1),available&present)
    return out


def compute(xy,team,sign,side):
    if sign not in (-1,1) or side not in SIDES:
        raise ValueError("orientation")
    own=team==side
    data=xy.astype(np.float64)
    if sign<0:
        data=np.array([105.,68.])-data
    base,active,visible,ball=path(data)
    support,a,ai=players(data[:,1:][:,own],ball,active,"team_")
    rivals,b,bi=players(data[:,1:][:,~own],ball,active,"def_")
    links=connection(ball,active,visible,(a,ai),(b,bi))
    joined={**base,**support,**rivals,**links}
    if len(joined)!=sum(map(len,(base,support,rivals,links))):
        raise ValueError("ambiguous feature keys")
    m=np.stack(list(joined.values()),axis=1).astype("<f4")
    return m,active,tuple(joined),len(base)



def signature(key,rev):
    return dict(code=rev,match=file_hash(BASE/(key+".json")),xy=file_hash(BASE/(key+".npz")))


def output(key,view):
    return CACHE/TAG/view/(key+".npz")


def result(key,view):
    return OUT/TAG/view/(key+".json")


def features(key,view,rev):
    if view not in VIEWS:
        raise ValueError("unknown trajectory")
    meta=load(BASE/(key+".json"))
    team=np.array([p["side"]for p in meta["players"]])
    with np.load(BASE/(key+".npz"),allow_pickle=False) as raw:
        pts=raw["xy"]
        if view=="seen":
            pts[~raw["seen"]]=np.nan
        period=raw["period"]
        ticks=np.rint(raw["t"]*10).astype("<i4")
    if sorted(set(team))!=sorted(SIDES):
        raise ValueError("unexpected side")
    clocks=[]
    epochs=[]
    xall=[]
    valids=[]
    checks=0
    header=None
    for half in (1,2):
        index=np.flatnonzero(period==half)
        data=pts[index]
        clock=ticks[index]
        if not np.all(np.diff(clock)==1):
            raise ValueError("irregular sampling")
        keep=clock%2==0
        clocks.append(clock[keep])
        epochs.append(period[index][keep])
        temp=[]
        active=None
        for side in SIDES:
            sign=meta["directions"][half-1]*(1 if side=="H" else -1)
            m,valid,names,part=compute(data,team,sign,side)
            current=dict(names=list(names),ballCount=part)
            if header is not None and current!=header:
                raise ValueError("different columns")
            header=current
            if active is not None and not np.array_equal(active,valid):
                raise ValueError("active team mismatch")
            active=valid
            # Recompute at early, mid and late cut points after physically
            # removing the future AND all history older than eight seconds.
            verify=np.unique(np.r_[0,2,4,12,25,40,70,80,81,np.arange(107,len(data),1279),len(data)-1])
            for q in verify:
                truncated=data[max(0,q-SPAN):q+1]
                past,mask,fields,n=compute(truncated,team,sign,side)
                if fields!=names or part!=n or mask[-1]!=valid[q] or not np.allclose(past[-1],m[q],rtol=2.e-6,atol=1.e-6):
                    idx=int(np.argmax(np.abs(past[-1]-m[q])))
                    raise ValueError(("causality",key,view,half,side,q,fields[idx],past[-1,idx],m[q,idx]))
                checks+=1
            temp.append(m[keep])
        weight=np.stack(temp,axis=0)
        if not np.array_equal(weight[0,:,0],weight[1,:,0]):
            raise ValueError("ball history mismatch")
        xall.append(weight)
        valids.append(active[keep])
    values=np.concatenate(xall,axis=1)
    ready=np.concatenate(valids)
    if not np.isfinite(values).all():
        raise ValueError("nonfinite values")
    target=output(key,view)
    target.parent.mkdir(parents=True,exist_ok=True)
    temp=target.with_suffix(".part")
    with temp.open("wb")as stream:
        np.savez(stream,x=values,tick=np.concatenate(clocks),scene=np.concatenate(epochs),ready=ready)
    temp.replace(target)
    return dict(key=key,view=view,header=header,frames=len(ticks),points=len(ready),ready=int(ready.sum()),
                checks=checks,version=signature(key,rev),digest=file_hash(target))


def read(key,view,rev):
    doc=load(result(key,view))
    if ((doc["key"],doc["view"])!=(key,view)or doc["version"]!=signature(key,rev)
        or doc["digest"]!=file_hash(output(key,view))):
        raise ValueError("different geometry cache")
    return doc


def main():
    p=argparse.ArgumentParser()
    p.add_argument("keys",nargs="*")
    p.add_argument("--view",action="append",choices=VIEWS)
    args=p.parse_args()
    cases=args.keys or keys()
    if set(cases)-set(keys()):
        raise ValueError("unknown match")
    rev=version()
    start=time.monotonic()
    for view in args.view or VIEWS:
        for key in cases:
            path=result(key,view)
            if not path.exists():
                save(path,features(key,view,rev))
            d=read(key,view,rev)
            print(view,key,d["ready"],d["points"],d["checks"],round(time.monotonic()-start,2),flush=True)
    if rev!=version():
        raise ValueError("features changed during execution")


if __name__=="__main__":
    main()

