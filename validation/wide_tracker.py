"""Online associations for a fixed camera. Rendering never changes saved measurements."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.optimize import linear_sum_assignment

from football.net import Detection
from football.tracks import People, feature

OPTIONS={"current":None,**{f"{key}-{label}":(key,limit) for key in ("location","velocity","color")
                           for limit,label in ((.75,"short"),(1.50,"long"))}}


def centre(p):
    x,y,w,h=p[:4]
    return np.array([.5*(x+w),.5*(y+h)],float)


def height(p):
    return p[3]-p[1]


def kit(p):
    return feature(p[6]) if p[6] is not None else np.full(4,np.nan)


def basic(rows,clock):
    tracker=People()
    matrix=np.eye(3)
    result=[]
    for t,data in zip(clock,rows,strict=True):
        people=[Detection(np.asarray(p[:4]),"player",p[4])for p in data]
        tracker.update(people,matrix,t)
        result.append([int(p.track)for p in people])
    return result


@dataclass
class Path:
    idx:int
    t:float
    centre:np.ndarray
    speed:np.ndarray
    size:float
    kit:np.ndarray
    length:int=1

    def add(self,q,t):
        last=centre(q)
        elapsed=t-self.t
        instant=(last-self.centre)/elapsed
        vmax=5.*max(self.size,height(q))
        instant*=min(1.,vmax/max(1.,float(np.linalg.norm(instant))))
        amount=.56 if self.length>1 else .78
        self.speed=(1-amount)*self.speed+amount*instant
        self.centre=last
        self.t=t
        self.size=.62*self.size+.38*height(q)
        appearance=kit(q)
        if np.isfinite(appearance).all():
            self.kit=appearance if not np.isfinite(self.kit).all() else .75*self.kit+.25*appearance
        self.length+=1


def connect(live,rows,t,criterion):
    if not live or not rows:
        return {}
    old=np.array([p.centre for p in live])
    v=np.array([p.speed for p in live])
    lapse=np.array([t-p.t for p in live])[:,None]
    current=np.array([centre(p) for p in rows])[None,:,:]
    if criterion!="location":
        old+=v*np.minimum(lapse,.50)
    change=current-old[:,None]
    change[:,:,1]*=1.38
    a=np.array([r.size for r in live])[:,None]
    b=np.array([height(p)for p in rows])[None,:]
    radius=np.maximum((a+b)*.5,12.)*(.53+2.5*np.minimum(lapse,.65))
    cost=np.linalg.norm(change,axis=-1)/radius+.64*abs(np.log(a/b))
    cost+=np.minimum(.48,.4*np.maximum(lapse-.18,0))
    if criterion=="color":
        before=np.array([p.kit for p in live])
        after=np.array([kit(p) for p in rows])
        color=np.linalg.norm(before[:,None,:]-after[None,:,:],axis=-1)
        cost+=np.where(np.isfinite(color),np.minimum(.85,color/100),.1)
    ceiling=1.28 if criterion=="color" else 1.18
    i,j=linear_sum_assignment(np.minimum(ceiling,cost))
    return {int(y):live[x]for x,y in zip(i,j,strict=True) if cost[x,y]<ceiling}


def assign(rows,clock,mode):
    if any(v<=u for u,v in zip(clock,clock[1:])):
        raise ValueError("increasing sample times required")
    if mode=="current":
        return basic(rows,clock)
    method,limit=OPTIONS[mode]
    out=[]
    actor=0
    alive=[]
    for t,boxes in zip(clock,rows,strict=True):
        alive=[a for a in alive if t-a.t<=limit]
        match=connect(alive,boxes,t,method)
        tracks=[]
        for j,p in enumerate(boxes):
            if j in match:
                link=match[j]
                link.add(p,t)
            else:
                actor+=1
                link=Path(actor,t,centre(p),np.zeros(2),height(p),kit(p))
                alive.append(link)
            tracks.append(link.idx)
        if len(set(tracks))!=len(tracks):
            raise ValueError("duplicate ID")
        out.append(tracks)
    return out


def can_fill(q,others,wh):
    w,h=wh
    x,y,r,b=q
    if not (0<=x<r<=w and 0<=y<b<=h):
        return False
    for box in others:
        a,c,d,e=box[:4]
        common=max(0,min(d,r)-max(a,x))*max(0,min(b,e)-max(c,y))
        if common>=.45*min((d-a)*(e-c),(r-x)*(b-y)):
            return False
    return True


def predict(clock,idx,trace):
    if len(trace)<3:
        return None
    (i,a),(j,b),(k,c)=trace[-3:]
    if not (i+1==j and j+1==k and 0<idx-k<=2 and min(a[4],b[4],c[4])>=.4):
        return None
    v=(centre(c)-centre(a))/(clock[k]-clock[i])
    if (np.linalg.norm(v)>4*height(c) or
        np.linalg.norm(centre(b)-.5*(centre(a)+centre(c)))>.22*height(c)):
        return None
    return np.asarray(c[:4])+np.tile(v*(clock[idx]-clock[k]),2)


def live(rows,ids,clock,wh):
    records={}
    extras=[]
    for i,(boxes,names) in enumerate(zip(rows,ids,strict=True)):
        seen=set(names)
        extra={}
        for name,track in records.items():
            if name in seen:
                continue
            x=predict(clock,i,track)
            if x is not None and can_fill(x,[*boxes,*extra.values()],wh):
                extra[name]=x.tolist()
        for q,name in zip(boxes,names,strict=True):
            records[name]=[*records.get(name,[])[-2:],(i,q)]
        records={s:v for s,v in records.items() if i-v[-1][0]<2}
        extras.append(extra)
    return extras


def after(rows,ids,clock,wh):
    extra=[{}for _ in rows]
    prev={}
    for i,(boxes,names) in enumerate(zip(rows,ids,strict=True)):
        for name,box in zip(names,boxes,strict=True):
            if name in prev:
                j,p=prev[name]
                if 1<i-j<=3 and min(p[4],box[4])>=.4 and (
                    np.linalg.norm(centre(box)-centre(p))<4*height(p)*(clock[i]-clock[j])):
                    for step in range(j+1,i):
                        a=(clock[step]-clock[j])/(clock[i]-clock[j])
                        coords=[(1-a)*x+a*y for x,y in zip(p[:4],box[:4],strict=True)]
                        if can_fill(coords,[*rows[step],*extra[step].values()],wh):
                            extra[step][name]=coords
            prev[name]=(i,box)
    return extra


def samples(meta,rows,ids,times,additional=None):
    w,h=meta["width"],meta["height"]
    output=[]
    for i,(boxes,names,t)in enumerate(zip(rows,ids,times,strict=True)):
        kept=list(zip(names,boxes,strict=True))
        added=additional[i] if additional is not None else {}
        if set(added)&set(names):
            raise ValueError("overwriting a detection")
        targets=[]
        for actor,q in [*kept,*added.items()]:
            x,y,r,b=q[:4]
            targets.append(dict(id=str(actor),u=(r+x)*.5/w,v=b/h,w=(r-x)/w,h=(b-y)/h,side="?",
                                extra=actor in added))
        output.append(dict(t=t,scene=0,status="play",players=targets,ball=None))
    return output

