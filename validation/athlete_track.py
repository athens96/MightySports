"""Past-only association on calibrated points. No GT, no player identity lookup or field interpolation."""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass,field
import time
import argparse

import numpy as np
from scipy.optimize import linear_sum_assignment

from common import CACHE,HERE,guard,load,save
from matchers import assign
from score_teams import field as projection
import athlete_video as video

TAG="athlete-track"
ARMS=("previous","motion","stable","forecast")
MAX_SPEED=10.5
MEMORY=.70
BRIDGE=.36
RADIUS=2.4


def team_class(proportion):
    if proportion==.5:
        return -1
    return int(proportion<.5)


@dataclass
class Track:
    number:int
    t:float
    point:np.ndarray
    score:float
    votes:float
    v:np.ndarray=field(default_factory=lambda:np.zeros(2))
    observations:int=1
    recent:deque=field(default_factory=lambda:deque(maxlen=8))

    def future(self,t):
        age=t-self.t
        return self.point+self.v*age*np.exp(-max(0.,age-.20))

    def refresh(self,t,point,score,votes):
        dt=t-self.t
        if dt<=0 or dt>MEMORY:
            raise ValueError("track clock")
        v=(point-self.point)/dt
        v/=max(1.,np.linalg.norm(v)/MAX_SPEED)
        self.v=v if self.observations==1 else .55*v+.45*self.v
        self.point=point
        self.t=t
        self.votes=.76*self.votes+.24*votes
        self.score=.62*self.score+.38*score
        self.observations+=1
        self.recent.append(t)

    def weight(self,t):
        availability=sum(t-s<=1.4 for s in self.recent)/8.
        return .40*abs(2*self.votes-1)+.35*self.score+.25*availability

    def candidate(self,t):
        if self.observations<2 or abs(self.votes-.5)<.05:
            return None
        missing=self.t<t
        if missing and (self.observations<3 or t-self.t>BRIDGE):
            return None
        xy=self.future(t)if missing else self.point
        if not (-1.5<=xy[0]<=106.5 and -1.5<=xy[1]<=69.5):
            return None
        return [self.number,team_class(self.votes),float(xy[0]),float(xy[1]),int(missing)]


def link_recent(previous,points):
    if not len(previous)or not len(points):
        return []
    x=np.array([p.point for p in previous])
    d=np.linalg.norm(x[:,None]-points[None],axis=-1)
    return assign(np.where(d<=RADIUS,d,np.inf))


def link_velocity(previous,points,votes,t):
    if not len(previous)or not len(points):
        return []
    age=np.array([t-q.t for q in previous])[:,None]
    predicted=np.array([q.future(t)for q in previous])
    residual=np.linalg.norm(predicted[:,None]-points[None],axis=-1)
    p=np.array([q.votes for q in previous])[:,None]
    gap=np.maximum(0.,age-.21)
    hue_error=np.abs(p-votes[None])
    cost=residual/(1.1+6.5*age)+.85*hue_error+.44*gap
    admissible=(cost<1.0)&(residual<1.1+8.5*age)
    # One extra column per active track means every track may be left unmatched.
    aug=np.hstack([np.where(admissible,cost,1e3),np.ones((len(previous),len(previous)))])
    a,b=linear_sum_assignment(aug)
    return [(int(i),int(j))for i,j in zip(a,b) if j<len(points)]


def display(tracks,t):
    candidates=[]
    for q in tracks:
        item=q.candidate(t)
        if item is not None:
            candidates.append((item[-1],-q.weight(t),q.number,item))
    visible=[]
    counts=[0,0]
    for absent,_,_,item in sorted(candidates):
        i,side,x,y,_=item
        if counts[side]>=11:
            continue
        if absent and any((u-x)**2+(v-y)**2<=1.3**2 for _,_,u,v,_ in visible):
            continue
        visible.append(item)
        counts[side]+=1
    return [q for q in visible if not q[-1]],visible


class Flow:
    def __init__(self,use_motion):
        self.motion=use_motion
        self.tracks=[]
        self.t=None
        self.serial=0

    def step(self,t,xy,prob,votes):
        if self.t is not None and t<=self.t:
            raise ValueError("samples must increase")
        self.t=t
        kept=[r for r in self.tracks if t-r.t<=MEMORY]
        links=link_velocity(kept,xy,votes,t)if self.motion else link_recent(kept,xy)
        pairs={j:i for i,j in links}
        active=[]
        observations=[]
        for j,point in enumerate(xy):
            if j in pairs:
                track=kept[pairs[j]]
                track.refresh(t,point,prob[j],votes[j])
            else:
                self.serial+=1
                track=Track(self.serial,t,point,prob[j],votes[j])
                track.recent.append(t)
            active.append(track)
            observations.append([track.number,team_class(votes[j]),float(point[0]),float(point[1]),0])
        if self.motion:
            active.extend(u for u in kept if u.t<t)
        self.tracks=active
        return observations


def series(meta,measurements):
    first=Flow(False)
    second=Flow(True)
    project=projection(meta["camera"])
    for q in measurements:
        boxes=np.asarray(q["boxes"],float).reshape(-1,5)
        points=project(boxes[:,:4])
        votes=np.asarray(q["votes"],float)/64.
        t=q["pts"]/1e6
        if not np.isfinite(points).all() or len(points)!=len(votes):
            raise ValueError("bad detections")
        straight=first.step(t,points,boxes[:,4],votes)
        motion=second.step(t,points,boxes[:,4],votes)
        stable,forecast=display(second.tracks,t)
        yield dict(i=q["i"],pts=q["pts"],previous=straight,motion=motion,stable=stable,forecast=forecast)


def check(data,input_,version):
    if (data["revision"],data["key"],data["input"])!=(version,input_["key"],input_["revision"]):
        raise ValueError("input changed")
    for r,q in zip(data["records"],input_["records"],strict=True):
        if (r["pts"],r["i"],len(r["motion"]))!=(q["pts"],q["i"],len(q["boxes"])):
            raise ValueError("different video samples")
        if [p[1:]for p in r["previous"]]!=[p[1:]for p in r["motion"]]:
            raise ValueError("association changed data")
        if r["stable"]!=[p for p in r["forecast"]if not p[4]]:
            raise ValueError("forecast replaced a measurement")
        for k in ARMS:
            ps=r[k]
            if len({p[0]for p in ps})!=len(ps):
                raise ValueError("duplicate ID")
            if k in ("stable","forecast")and any(sum(p[1]==t for p in ps)>11 for t in (0,1)):
                raise ValueError("count exceeded")


def path(meta):
    return CACHE/TAG/(meta["seq"]+".json")


def revision():
    return guard(TAG,[HERE/f for f in ("athlete_track.py","ATHLETE_TRACK.md","score_teams.py","matchers.py",
                  "athlete_video.py","aerial_sensor.py")])


def run():
    cli=argparse.ArgumentParser()
    cli.add_argument("--part",nargs="+",choices=video.SUBSETS,default=video.source.SPLITS)
    args=cli.parse_args()
    rev=revision()
    initial=video.revision()
    start=time.monotonic()
    for meta in video.source.source_list(args.part):
        source=load(video.path(meta))
        video.check(meta,source,initial)
        if path(meta).exists():
            check(load(path(meta)),source,rev)
            continue
        records=list(series(meta,source["records"]))
        doc=dict(input=initial,key=meta["seq"],revision=rev,records=records)
        check(doc,source,rev)
        save(path(meta),doc)
        print(meta["seq"],{k:sum(len(r[k])for r in records)for k in ARMS},round(time.monotonic()-start,2),flush=True)
    assert revision()==rev and video.revision()==initial


if __name__=="__main__":
    run()

