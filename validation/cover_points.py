"""Decide whether the visible back-to-front extent is safe to report.

A timeline is a single period at 10 or 5 Hz, indexed by deciseconds.
Each item maps stable outfield tracks to their observed (x,y). No completed
locations, provider possession or event labels are needed by these methods.
"""
from __future__ import annotations

from typing import NamedTuple


LIMIT=30.0
RATES=(10,5)
SIDES=("H","A")
PRESENT=("players","depth","width","dx","dy","toGoal","toLine")
MEMORY=("recent","latest","oldest","age","low8","low12","ten","high8","high12")
VARIABLES=PRESENT+MEMORY
EPS=1e-9


class Bounds(NamedTuple):
    low8:float
    low12:float
    high8:float|None
    high12:float|None
    recent:int
    depth:float
    oldest:float
    mean:float
    span:float


def on_field(x,y):
    return 0<=x<=105 and 0<=y<=68


def width(a):
    return max(a)-min(a)


def limits(timeline,tick,rate,*,after=False):
    if rate not in RATES or not timeline.get(tick):
        raise ValueError("expected a current sample at 5 or 10 Hz")
    latest={}
    high={v:-float("inf") for v in (8,12)}
    low={v:float("inf") for v in (8,12)}
    for dt in range(0,21,10//rate):
        current=timeline.get(tick+dt if after else tick-dt)
        if not current:
            break
        span=dt/10
        for uid,(x,y) in current.items():
            if not on_field(x,y):
                raise ValueError("invalid observation")
            latest.setdefault(uid,(x,span))
            for v in (8,12):
                high[v]=max(high[v],x-v*span)
                low[v]=min(low[v],x+v*span)
    def upper(v):
        if len(latest)!=10:
            return None
        return max(x+v*s for x,s in latest.values())-min(x-v*s for x,s in latest.values())
    ages=[age for x,age in latest.values()]
    return Bounds(high[8]-low[8],high[12]-low[12],upper(8),upper(12),len(latest),
                  width([x for x,t in latest.values()]),max(ages),sum(ages)/len(ages),span)


def features(timeline,tick,rate,ball):
    """A causal call. Only the current point and earlier samples can be read."""
    now=timeline[tick]
    if len(now)<5 or not ball or not on_field(*ball):
        raise ValueError("a live compact call requires players and ball")
    xs,ys=zip(*now.values())
    cx,cy=sum(xs)/len(xs),sum(ys)/len(ys)
    b=limits(timeline,tick,rate)
    features=(len(now),width(xs),width(ys),abs(cx-ball[0]),abs(cy-ball[1]),min(cx,105-cx),min(ball[1],68-ball[1]),
              b.recent,b.depth,b.oldest,b.mean,b.low8,b.low12,int(b.recent==10),
              b.high8 if b.high8 is not None else 0,b.high12 if b.high12 is not None else 0)
    return {key:round(float(value),7)for key,value in zip(VARIABLES,features,strict=True)}


def hindsight(timeline,tick,rate):
    """For verification only. Kept apart from all fitted or scored inputs."""
    b=limits(timeline,tick,rate,after=True)
    return dict(ahead=b.span,next8=round(b.low8,7),next12=round(b.low12,7))


def pack(timeline,ball,snapshots,rate):
    visible=[]
    later=[]
    for half,t,h,a in snapshots:
        if t!=int(t) or h["owner"]!=a["owner"]:
            raise ValueError("inconsistent board tick")
        tick=int(t*10)
        for side,row in zip(SIDES,(h,a),strict=True):
            if row["compact"] not in ("met","adjust"):
                continue
            if row["owner"] is None or row["n"]!=len(timeline[side][tick]):
                raise ValueError("different live observations")
            current=features(timeline[side],tick,rate,ball[tick])
            if (current["depth"]<LIMIT-EPS and row["compact"]!="met" or
                current["depth"]>LIMIT+EPS and row["compact"]!="adjust"):
                raise ValueError("inconsistent live extent")
            visible.append([half,int(t),side,row["compact"],current])
    # No lookahead value is exposed to the inference code.
    for half,t,side,status,_ in visible:
        later.append([half,t,side,hindsight(timeline[side],t*10,rate)])
    return visible,later

