"""Short motion links. All coordinates and player hints come from the same detector run."""
from __future__ import annotations
from functools import lru_cache
import numpy as np

from aerial_sensor import setup,TYPES
from orb_features import diameter,DRONE

MODES=("peak","chain","joint","review")
DELAY=3
LOOK=18
K=16


@lru_cache(maxsize=2)
def mapper(camera):
    return setup(TYPES[camera])[0]


def eligible(points):
    a=np.asarray(points)
    return np.isfinite(a).all(axis=-1) & (a>=0.).all(axis=-1) & (a<=[105.,68.]).all(axis=-1)


def closest(q,positions):
    group=np.asarray([p[2:4] for p in q["forecast"]],float)
    if not len(group):
        return np.full(len(positions),np.inf)
    return np.linalg.norm(positions[:,None]-group,axis=2).min(axis=1)


def observations(camera,records):
    xy=np.asarray([r["xy"] for r in records],float)
    counts=np.asarray([r["strength"]for r in records],float)
    stamp=np.asarray([r["pts"]for r in records],float)/1e6
    if xy.shape!=(len(records),K,2) or np.any(np.diff(stamp)<=0):
        raise ValueError("clock or shape")
    if not (np.all((counts>=0)&(counts<=64))and np.all(np.diff(counts,axis=1)<=0)):
        raise ValueError("invalid vote ordering")
    scale=diameter(camera,xy[:,:,1].ravel()).reshape(counts.shape)
    mapped=mapper(camera)(xy)
    if not np.isfinite(mapped).all():
        raise ValueError("projection")
    # Comparing the same pixel over time helps reject bright stationary line markings.
    stuck=np.zeros_like(counts)
    for j,(p,s) in enumerate(zip(xy,scale,strict=True)):
        if j:
            before=xy[max(0,j-LOOK):j]
            repeated=np.linalg.norm(p[None,:,None]-before[:,None],axis=3).min(axis=2)<s*.60
            stuck[j]=repeated.sum(axis=0)
    d=np.stack([closest(q,p)for q,p in zip(records,mapped,strict=True)])
    # A high value is evidence in favor of the candidate. It is not a calibrated likelihood.
    quality=np.log((counts+1.)/(65.-counts))+1.30
    near=np.exp(-.5*(d/3.8)**2)
    bias=.85*near-.38*np.minimum(1.,d/15.)
    bias-=np.minimum(2.7,stuck*.43)*(1-.85*near)
    margin=np.maximum(np.maximum(-mapped,mapped-[105.,68.]),0.)
    bias-=.95*np.minimum(1.,np.linalg.norm(margin,axis=2)/4)
    return xy,counts,stamp,scale,quality,bias


def link(positions,t,scale,quality):
    """Best available earlier evidence per candidate. A restart has zero path evidence."""
    evidence=np.zeros_like(quality)
    velocity=np.zeros_like(positions)
    for i,q in enumerate(positions):
        support=np.zeros(K,float)
        carry=np.zeros((K,2),float)
        for j in range(i-1,max(-1,i-DELAY-1),-1):
            dt=abs(t[i]-t[j])
            s=(scale[i,:,None]+scale[j])/2
            displacement=q[:,None]-positions[j]
            distance=np.linalg.norm(displacement,axis=2)/s
            residual=np.linalg.norm(displacement-velocity[j]*dt,axis=2)/s
            proximity=distance/(1.8+50*dt)
            innovation=residual/(1.4+23*dt)
            cost=.42*proximity+.77*np.minimum(innovation,2.0*proximity)
            value=np.clip(.74*evidence[j],-3.,3.)+.92-.7*(i-j-1)-cost
            value[(distance>2.3+105*dt)|(quality[j][None,:]<-2.0)]=-10.
            prev=np.argmax(value,axis=1)
            option=value[np.arange(K),prev]
            take=option>support
            support[take]=option[take]
            delta=displacement[np.arange(K),prev]/dt
            carry[take]=.74*delta[take]+.26*velocity[j,prev[take]]
        evidence[i]=quality[i]+support
        velocity[i]=carry
    return evidence


def analyse(camera,records):
    if not records:
        return []
    xy,counts,t,scale,quality,bias=observations(camera,records)
    motion=link(xy,t,scale,quality)
    joint=link(xy,t,scale,quality+bias)
    review=joint.copy()
    for j in range(len(t)):
        end=min(j+DELAY+1,len(t))
        s=slice(j,end)
        a=(quality+bias)[s][::-1]
        future=link(xy[s][::-1],t[s][::-1],scale[s][::-1],a)[-1]
        review[j]+=.75*(future-a[-1])
    raw=dict(peak=counts,chain=motion,joint=joint,review=review)
    output=[]
    for i,r in enumerate(records):
        m=dict(i=r["i"],pts=r["pts"])
        for key,values in raw.items():
            idx=int(np.argmax(values[i]))
            j=min(len(records)-1,i+DELAY) if key=="review"else i
            m[key]=dict(xy=xy[i,idx].tolist(),rank=idx,score=float(values[i,idx]),
                        votes=int(counts[i,idx]),known=records[j]["pts"])
        assert m["peak"]["rank"]==0
        output.append(m)
    return output

