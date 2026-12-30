"""Cross-check every tick first, evaluate two DFL clocks without aligning to predictions."""
from __future__ import annotations
import collections

import numpy as np

from common import load,ratio
import feeds
import pitch_status
import wall_stream as stream
from field_play import require

GROUPS={"FreeKick":"restart","ShotAtGoal":"shot","Penalty":"penalty","CornerKick":"corner",
        "ThrowIn":"throw","GoalKick":"goal"}
INCLUDE=("direct","restart","shot","penalty","corner","goal","throw")
TIMES=(-2000,-1000,-500,0,500)
SPLITS=("all","active","inactive","unknown")


def locate(stamp,clocks):
    hits=[]
    for c in clocks:
        delta=round(1000*(stamp-c["utc"]))
        if 0<=delta<=40*(c["last"]-c["first"]):
            hits.append((c["period"],delta))
    require(len(hits)==1,"one clock for event time")
    return hits[0]


def labels(key):
    path=feeds.singleton(feeds.DFL,"*03_02*"+key+".xml")
    xml=feeds.tree(path)
    meta=load(stream.inputs(key)[0])
    clocks=meta["clocks"]
    require(len(clocks)==2 and all(c["period"]==i+1 and c["last"]-c["first"]+1==meta["halves"][i]
                               for i,c in enumerate(clocks)),"DFL game length")
    seen=set()
    rows=[]
    for e in xml.iter("Event"):
        if len(e)==0 or e[0].tag not in GROUPS:continue
        kind=GROUPS[e[0].tag]
        if kind=="restart":
            require(len(e[0])and e[0][0].tag in ("ShotAtGoal","Play"),"free kick child")
            if e[0][0].tag=="ShotAtGoal":kind="direct"
        tag=e.get("EventId")
        require(e.get("MatchId")=="DFL-MAT-"+key and tag and tag not in seen and len(e)==1,"DFL event identity")
        seen.add(tag)
        h,ms=locate(feeds.iso(e.get("EventTime")),clocks)
        times=dict(feed=ms)
        if e.get("CalculatedTimestamp"):
            require(e.get("CalculatedFrame")and kind in ("shot","direct"),"calculated shot")
            h2,ts=locate(feeds.iso(e.get("CalculatedTimestamp")),clocks)
            frame=(int(e.get("CalculatedFrame"))-clocks[h-1]["first"])*40
            require(h==h2 and ts%40==0 and abs(ts-frame)<=40,"at most one original observation apart")
            times.update(calc=ts,frame=frame)
        rows.append((h,kind,times))
    return rows


def intervals(on):
    on=np.asarray(on,bool)
    require(on.ndim==1,"one half")
    changes=np.diff(on.astype("i1"),prepend=np.int8(0),append=np.int8(0))
    starts=np.flatnonzero(changes==1)
    ends=np.flatnonzero(changes==-1)
    length=ends-starts
    require(np.all(length>=1)and int(length.sum())==int(on.sum()),"sequence ends clipped to each half")
    return starts,length


def near(ms,n,window,shift=0):
    # A tick at t is near if at least one set piece time + shift lies in [t-window,t+window].
    times=np.sort(np.asarray(ms,dtype="i8"))+shift
    require(n>0 and window>=0,"valid interval")
    grid=100*np.arange(n,dtype="i8")
    return np.searchsorted(times,grid+window,side="right")>np.searchsorted(times,grid-window,side="left")


def spans(q,states,free):
    n=len(states)
    masks={"all":np.ones(n,bool),"active":states==1,"inactive":states==0,"unknown":states<0}
    ranges={"near":near(free,n,2000),"within":near(free,n,5000),"shifted":near(free,n,2000,-15000)}
    result=[]
    for i,mode in enumerate(stream.MODES):
        instant,display=q[i].T>0
        starts,values=intervals(display)
        for label,keep in masks.items():
            p=keep&display
            row=dict(mode=mode,status=label,ticks=int(keep.sum()),fresh=int((keep&instant).sum()),
                shown=int(p.sum()),three=int((p&(q[i,:,1]==3)).sum()),four=int((p&(q[i,:,1]>3)).sum()))
            for field,r in ranges.items():
                row[field+"N"]=int((r&keep).sum())
                row[field]=int((r&p).sum())
            if label=="all":
                row.update(stretches=len(starts),longest=int(max(values.tolist(),default=0)),
                          seconds1=int((values>=10).sum()),seconds5=int((values>=50).sum()))
            result.append(row)
    return result


def at(t,offset,p):
    tick=(t+offset)//100
    if not 0<=tick<len(p):return None
    return tuple(int(x)for x in p[tick])


def evaluate():
    live=stream.version()
    state=pitch_status.version()
    checks=collections.Counter()
    totals=[]
    events=[]
    for key in stream.games():
        doc,parts=stream.read(key,live)
        info,qual=pitch_status.read(key,state)
        checks.update(games=1,ownership=doc["owners"],boundary=doc["verified"])
        e=labels(key)
        for h,(array,marks)in enumerate(zip(parts,qual,strict=True),1):
            status=marks[stream.grid(len(marks)),0]
            require(array.shape==(3,len(status),2),"same 10Hz indices")
            fks=[t["feed"]for period,cat,t in e if period==h and cat in ("direct","restart")]
            checks.update(ticks=len(status),observations=len(marks))
            totals.extend(dict(game=key,period=h,**a)for a in spans(array,status,fks))
            for period,kind,t in e:
                if period!=h:continue
                if "calc"in t:
                    checks.update(both=1,changed=int(t["calc"]!=t["frame"]),
                        grid=int(t["calc"]//100!=t["frame"]//100),difference=abs(t["calc"]-t["feed"]))
                    checks["peak"]=max(checks["peak"],abs(t["calc"]-t["feed"]))
                    checks["alternate"]+=int(any(at(t["calc"],offset,arm)!=at(t["frame"],offset,arm)
                                                  for arm in array for offset in TIMES))
                checks.update(events=1)
                for clock,stamp in t.items():
                    for j,mode in enumerate(stream.MODES):
                        for offset in TIMES:
                            result=at(stamp,offset,array[j])
                            events.append(dict(game=key,period=h,kind=kind,clock=clock,offset=offset,mode=mode,n=1,
                                   available=int(result is not None),fresh=int(bool(result and result[0])),
                                   shown=int(bool(result and result[1])),members=result[1]if result else 0))
    return dict(checks),totals,events

