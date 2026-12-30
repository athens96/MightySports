"""Build independent local track numbers and directions using only the prefix seen so far."""
from __future__ import annotations

from collections import Counter
import math
import numpy as np
from scipy.spatial.distance import cdist

from common import HERE
from matchers import assign
import pass_motion as motion
import playback
from ussf_quality import direction

SETTINGS=("native","first","long")
SIDES=("H","A")


class Tracks:
    def __init__(self,rate):
        self.actors={}
        self.issued=0
        self.rate=rate
        self.counts=Counter()

    def step(self,flag,xy):
        if flag not in (0,1) or not np.isfinite(xy).all():
            raise ValueError("invalid membership")
        links=np.zeros(len(xy),dtype=np.int32)
        v=np.zeros_like(xy)
        if flag in self.actors:
            position,velocity,numbers=self.actors[flag]
            direct=cdist(position,xy)
            threshold=14./self.rate+.6
            expected=cdist(position+velocity,xy)
            cost=np.where(direct<=threshold+1e-6,expected+.25*direct,np.inf)
            for before,after in assign(cost):
                links[after]=numbers[before]
                delta=xy[after]-position[before]
                v[after]=.7*delta+.3*velocity[before]
                self.counts["links"]+=1
                self.counts["reordered"]+=int(before!=after)
                self.counts["far"]+=int(direct[before,after]>threshold)
            self.counts["lost"]+=len(position)-int(np.count_nonzero(links))
            self.counts["restarted"]+=int(np.sum(links==0))
        for j in np.flatnonzero(links==0):
            self.issued+=1
            links[j]=self.issued
        if len(np.unique(links))!=len(links):
            raise ValueError("duplicate track")
        self.actors[flag]=(xy,v,links)
        return links


def trajectories(points,flags,hz):
    if not len(points) or hz not in (5,10):
        raise ValueError("unsupported rate")
    link=Tracks(hz)
    keepers={}
    frames=[]
    for i in range(0,len(points),10//hz):
        teams=[]
        for flag in (1,0):
            pos=points[i,:-1][flags[i,:-1]==flag]
            if not 1<=len(pos)<=11:
                raise ValueError("invalid team count")
            ids=link.step(flag,pos)
            if i==0:
                keepers[flag]={1:int(ids[np.argmin(pos[:,0])]),-1:int(ids[np.argmax(pos[:,0])])}
            teams.append([(int(j),round(float(x),3),round(float(y),3))for j,(x,y)in zip(ids,pos,strict=True)])
        frames.append((i/10,teams,np.round(points[i,-1],3).tolist()))
    metadata=dict(links=0,reordered=0,far=0,lost=0,restarted=0)
    metadata.update(link.counts)
    populated=sum(len(p)for _,s,_ in frames for p in s)
    if metadata["links"]+link.issued!=populated or metadata["far"]:
        raise ValueError("invalid identity accounting")
    return frames,keepers,dict(metadata,players=populated,issued=link.issued)


def convert(item,keepers,advance,radius):
    t,teams,ball=item
    players=[]
    for side,flag,sign in (("H",advance,1),("A",1-advance,-1)):
        for actor,x,y in teams[1-flag]:
            role="keeper"if actor==keepers[flag][sign]else"player"
            sx,sy=round(x*10),round(y*10)
            players.append([actor,side,role,sx-4,sy-13,sx+4,sy,x,y])
    own=playback.identified(players,ball,radius,.25)
    return dict(t=t,period="전반",scene=1,state="play",map=True,calibrated=True,p=players,owner=own,
                b=[round(ball[0]*10,1),round(ball[1]*10,1),1,"coordinates",*ball])


def format_record(rows,events,hz):
    # A constant duration and label independent of source, order and eventual outcome.
    game=playback.record(dict(directions=[1],title="구간"),hz,rows,events)
    if rows[-1]["t"]>=120:
        raise ValueError("unsupported sample")
    game["settings"]["end"]=game["info"]["duration"]=120.
    return game


def evidence(frames,keepers,attack,hz,arm):
    extended=arm=="long"
    radius=1.55 if extended else playback.contact_radius(hz)
    engine=motion.Motion("long") if extended else playback.CoordinateLog(hz)
    rows=[]
    for source in frames:
        r=convert(source,keepers,attack,radius)
        if extended:
            engine.push(r)
        else:
            engine.step(r)
        rows.append(r)
    if extended:
        engine.finish()
    logs=[dict(e,id=f"v{i}") for i,e in enumerate(engine.events)if e["known"]<=rows[-1]["t"]+1e-6]
    if any(not e["from"]<e["t"]<e["known"]for e in logs):
        raise ValueError("invalid replay")
    return format_record(rows,logs,hz)


def geometry(frames,attack,hz):
    # Sanity control for available progress after the selected start.
    opened=frames[0][2]
    prev=opened
    free=close=None
    owns=None
    for t,teams,ball in frames:
        if (t>4.0 or not (0<=ball[0]<=105 and 0<=ball[1]<=68)
            or math.dist(ball,prev)>.6+48/hz+1e-6):
            break
        nearby=min(math.dist(ball,r[1:])for r in teams[1-attack])<=1.55
        if not t:
            owns=nearby
        if ball[0]-opened[0]>=max(12,5*t):
            if free is None:
                free=round(t*10)
            if close is None and nearby and owns:
                close=round(t*10)
        prev=ball
    return [free,close]


def sequence(x,team,mode):
    if mode not in SETTINGS or len(x)!=len(team):
        raise ValueError("bad sequence")
    hz=5 if mode=="first" else 10
    rows,keepers,counts=trajectories(x,team,hz)
    attack=int(direction(x[0],team[0])>=0)
    games=[evidence(rows,keepers,side,hz,mode) for side in (1,0)]
    # Reversing attack labels and the assumed goalkeepers must not change
    # the physical event stream.
    def normalize(game):
        return [tuple(e[k] for k in ("track","other","type","from","t","known"))for e in game["events"]]
    if normalize(games[0])!=normalize(games[1]):
        raise ValueError("team remapping altered contacts")
    return games,dict(attack=attack,counts=counts,steps=len(rows),size=len(x),
                      geometry=[geometry(rows,flag,hz) for flag in (1,0)])

