"""Post-hoc game-clock alignment without player identities or possession labels."""
from __future__ import annotations

from bisect import bisect_right
from collections import defaultdict

import numpy as np

from assist_play import scenes
from assist_tracks import require

ANCHOR_TOLERANCE=550
DEFAULT_DELAY=5000


class Clock:
    def __init__(self,ticks):
        self.origin=int(ticks["stamp"][0])
        self.elapsed=ticks["stamp"]-self.origin
        self.scene=scenes(ticks)
        self.period=ticks["period"]
        self.left=ticks["clock"]
        self.ok=ticks["available"]
        self.times={}
        self.bounds={}
        self.stops=np.zeros(len(ticks),dtype=bool)
        if len(ticks)>1:
            same=(np.diff(self.scene)==0)&(np.diff(self.left)==0)
            self.stops[:-1]|=same
            self.stops[1:]|=same
        for p in np.unique(self.period[self.ok]):
            which=np.flatnonzero(self.ok&(self.period==p))
            clock=self.left[which]
            values,order,n=np.unique(clock,return_index=True,return_counts=True)
            last=which[np.argsort(clock,kind="stable")[np.cumsum(n)-1]]
            self.times[int(p)]=(values,which[order],last,n)
        ids,starts=np.unique(self.scene,return_index=True)
        for z,a,b in zip(ids,starts,np.r_[starts[1:],len(ticks)],strict=True):
            if self.ok[a]:
                self.bounds[int(z)]=(int(self.elapsed[a]),int(self.elapsed[b-1]))

    def nearest(self,period,clock,tolerance=ANCHOR_TOLERANCE):
        index=self.times.get(period)
        if index is None:
            return None
        values,first,last,n=index
        pivot=int(values.searchsorted(clock))
        j=min((i for i in (pivot-1,pivot)if 0<=i<len(values)),
              key=lambda q:(abs(int(values[q])-clock),int(first[q])))
        error=int(values[j])-clock
        if abs(error)>tolerance:
            return None
        k=int(first[j])
        scene=int(self.scene[k])
        t=int(self.elapsed[k])
        a,b=self.bounds[scene]
        return dict(time=t,index=k,scene=scene,delta=error,matched=int(values[j]),stopped=bool(self.stops[k]),
                    tied=int(n[j]),spread=int(self.elapsed[last[j]])-t,previous=t-a,next=b-t,
                    edge=t-a<1000 or b-t<1000)

    def packet(self,span,anchor,goal):
        if not span:
            return "missing"
        if len(span)>1:
            return "multiple"
        if not anchor:
            return "untimed"
        _,a,b,_,_=span[0]
        if self.origin+anchor["time"]<a or self.origin+anchor["time"]>b:
            return "outside"
        if int(self.period[anchor["index"]])!=goal["quarter"]:
            return "other"
        return "inside"


def packet_index(meta):
    groups=defaultdict(list)
    for packet in meta["packets"]:
        groups[packet[0]].append(packet)
    return groups


class LastBall:
    def __init__(self,actions):
        self.actions=actions
        self.known=[q["known"]for q in actions]
        require(self.known==sorted(self.known),"replay order")
        self.used=set()

    def most_recent(self,anchor,delay=DEFAULT_DELAY):
        if anchor is None:
            return None,"unobserved"
        cursor=bisect_right(self.known,anchor["time"])-1
        if cursor<0:
            return None,"nohistory"
        item=self.actions[cursor]
        if anchor["scene"]!=item["scene"]:
            return None,"cut"
        lag=anchor["time"]-item["arrival"]
        if lag<0 or lag>delay:
            return None,"late"
        if item["kind"]!="pass":
            return None,item["kind"]
        if cursor in self.used:
            return None,"reused"
        self.used.add(cursor)
        return item,"pass"

