"""Position-only candidate features. Windows can end at any of the declared offsets."""
from __future__ import annotations

import numpy as np
from field_play import require

TIMES=(-2000,-1000,-500,0,500,1000,2000)
TARGETS=("short","shot")
ARMS=("constant","placement","movement","full")
POINTS=("first","second","third","rival","rival2","open","waiting","closing",
        "attack","defend","attack6","defend6","far","centre","near","fighters","space","spread","distance")
HISTORY=("missingPast",*("delta_"+k for k in POINTS))
BALL=("missingBall","missingPath","x","y","metres","past","speed")
COUNTERS=("instant","usable","side","history","reliable","ball","advanced","path","waiting","approaching","twoClose")


def legal(p):
    return p[np.isfinite(p).all(axis=1)&(np.abs(p-[52.5,34.])<=[54.5,36.]).all(axis=1)]


def nearby(stamps,a,ref):
    j=int(np.searchsorted(stamps,ref,"right"))-1
    if j<0 or ref-stamps[j]>45000:return None
    require(0<=ref-stamps[j]<=45000,"causal corner features")
    return a[j].astype("f8")


def flags(x):
    home=legal(x[0])
    away=legal(x[1])
    if min(len(home),len(away))<7:return None
    centre=float(np.median(np.r_[home[:,0],away[:,0]]))
    if abs(centre-52.5)<10:return None
    end=105.*(centre>52.5)
    marks=np.array([[end,0.],[end,68.]])
    d=np.linalg.norm(home[:,None,:]-marks,axis=2).min(axis=0)
    order=np.argsort(d)
    return marks[order[0]],float(d[order[1]]-d[order[0]])


def relative(points,edge):
    # Distance axes both point into the pitch from the chosen flag. No change in player order.
    return (points-edge)*np.where(edge>0,-1.,1.)


def team(row,boundary):
    a,b=[relative(legal(group),boundary)for group in row]
    if min(len(a),len(b))<7:return None
    d1=np.sort(np.linalg.norm(a,axis=1))
    d2=np.sort(np.linalg.norm(b,axis=1))
    def box(p,length=16.5,width=20.16):
        return (p[:,0]<=length)&(np.abs(p[:,1]-34)<=width)
    home=a[box(a)]
    distance=np.linalg.norm(home[:,None,:]-b,axis=2).min(axis=1)
    return np.array([*d1[:3],*d2[:2],d2[0]-d1[1],(d1<=15).sum(),(d2<=15).sum(),
        len(home),box(b).sum(),box(a,5.5,9.16).sum(),box(b,5.5,9.16).sum(),
        (home[:,1]>37).sum(),(np.abs(home[:,1]-34)<=3).sum(),(home[:,1]<31).sum(),(distance<=1.5).sum(),
        np.minimum(distance,6.).sum()/max(1,len(home)),np.std(home[:,1])if len(home)else 0.,
        np.mean(home[:,0])if len(home)else 0.],dtype="f8")


def ball_position(q):
    if q is None or not len(legal(q[None,:])):return None
    return q


def motion(current,old,edge):
    x=ball_position(current)
    y=ball_position(old)
    if x is None:return np.array([1.,1.,0.,0.,0.,0.,0.])
    r=relative(x,edge)
    present=np.linalg.norm(r)
    if y is None:return np.array([0.,1.,*r,present,0.,0.])
    return np.array([0.,0.,*r,present,np.linalg.norm(relative(y,edge)),np.linalg.norm(x-y)])


def build(times,people,balls,cut):
    now=nearby(times,people,cut)
    border=flags(now)if now is not None else None
    if border is None:return None
    edge,gap=border
    z=team(now,edge)
    then=nearby(times,people,cut-1_000_000)
    old=team(then,edge)if then is not None else None
    update=([0.,*(z-old)]if old is not None else[1.,*np.zeros_like(z)])
    current=nearby(times,balls,cut)
    previous=nearby(times,balls,cut-1_000_000)
    ball=motion(current,previous,edge)
    require(len(z)==len(POINTS)and len(update)==len(HISTORY)and len(ball)==len(BALL),"declared feature count")
    record=np.r_[z,update,ball]
    require(np.isfinite(record).all(),"valid screen numbers")
    return dict(inputs=record.tolist(),edge=edge.tolist(),margin=gap)


def windows(times,attacking,defending,balls):
    n=len(times)
    require(n>0 and np.all(np.diff(times)>0)and times.dtype.kind=="i"and len(balls)==len(attacking)==len(defending)==n
              and balls.shape==(n,2),"increasing ticks")
    a=np.full((n,2,max(attacking.shape[1],defending.shape[1]),2),np.nan,dtype="f8")
    for i,rows in enumerate((attacking,defending)):
        a[:,i,:rows.shape[1]]=rows
    seen=[]
    for dt in TIMES:
        limit=dt*1000
        stop=np.searchsorted(times,limit,"right")
        before=build(times[:stop],a[:stop],balls[:stop],limit)
        require(before==build(times,a,balls,limit),"future observations hidden")
        point=nearby(times[:stop],balls[:stop],limit)
        seen.append(dict(features=before,instant=point is not None,
              ball=None if ball_position(point)is None else point.tolist()))
    return seen


def monitor(views,true_flag):
    # Only used to judge the alignment after feature extraction. Ground truth flags remain out of the inputs.
    checks=[]
    for row in views:
        feat,p=row["features"],row["ball"]
        v=feat["inputs"]if feat else None
        have=v is not None
        side=have and np.linalg.norm(np.asarray(feat["edge"])-true_flag)<10
        history=have and not v[len(POINTS)]
        advanced=p is not None and np.linalg.norm(np.asarray(p)-true_flag)>5.
        checks.append({k:int(count)for k,count in zip(COUNTERS,(
          row["instant"],have,side,history,have and feat["margin"]>=5.,
          p is not None,advanced,have and not v[-len(BALL)+1],have and v[1]<=15.,
          history and v[len(POINTS)+2]<-1.,have and v[1]<=15. and v[3]<=15.),strict=True)})
    return checks


def columns(arm):
    return dict(constant=0,placement=len(POINTS),movement=len(POINTS)+len(HISTORY),
                full=len(POINTS)+len(HISTORY)+len(BALL))[arm]

