"""Reconstruct a unique, ordered NBA timeline from SportVU packets without play by play data."""
from __future__ import annotations

from collections import Counter
import argparse
from datetime import date
import math
import re
import subprocess
import time

import ijson
import numpy as np

from common import RAW, CACHE, HERE, OUT, file_hash, guard, load, save
from fetch import is_valid

TAG="assist-input"
MAPPING=OUT/"nba-index.json"
FRAME=np.dtype([("stamp","<i8"),("period","<i2"),("clock","<i4"),("shotClock","<i4"),
                 ("available","?"),("ball","<f8",(3,)),("team","i1",(10,)),("ids","<i4",(10,)),
                 ("player","<f8",(10,2))])


def require(ok,label):
    if not ok:
        raise ValueError("NBA tracking: "+label)


def version():
    return guard(TAG,[HERE/f for f in ("assist_tracks.py","nba_source.py","ASSIST_INPUT.md")])


def target(key):
    require(re.fullmatch("00215[0-9]{5}",key),"bad key")
    return CACHE/TAG/(key+".npz")


def report(key):
    return OUT/TAG/(key+".json")


def games():
    d=load(MAPPING)
    source=load(OUT/"sportvu-inputs.json")
    require(len(d["games"])==631 and len(d["excluded"])==5 and
            set(source)==set(d["games"].values())|set(d["excluded"]) and len(source)==636, "source index")
    return dict(sorted(d["games"].items()))


def batches(path,key):
    with subprocess.Popen(["bsdtar","-xOf",str(path)],stdout=subprocess.PIPE) as stream:
        try:
            preview=stream.stdout.peek(300)[:300]
            game=re.search(rb'"gameid"\s*:\s*"?([0-9]+)',preview)
            day=re.search(rb'"gamedate"\s*:\s*"([0-9-]{10})"',preview)
            require(game and day and game[1].decode("ascii").zfill(10)==key,"archive game")
            iso=date.fromisoformat(day[1].decode("ascii")).isoformat()
            for item in ijson.items(stream.stdout,"events.item",use_float=True):
                yield iso,item
            require(stream.wait(timeout=30)==0,"archive integrity")
        finally:
            stream.stdout.close()


def canonical(q):
    return (*q[:5],sorted(q[5],key=lambda z:(z[0],z[1])))


def timeline(sequence):
    unique={}
    totals=Counter()
    blocked=set()
    teams=None
    spans=[]
    known=set()
    for day,group in sequence:
        pair=tuple(int(group[s]["teamid"]) for s in ("home","visitor"))
        if teams is None:
            teams=pair
        require(pair==teams and pair[0]!=pair[1],"changed clubs")
        data=group.get("moments")or []
        idx=str(group["eventId"])
        totals["repeatedPacketId"]+=int(idx in known)
        known.add(idx)
        totals["packets"]+=1
        if not data:
            totals["empty"]+=1
            continue
        start=len(unique)
        for q in data:
            require(len(q)==6 and type(q[1]) is int and q[1]>0 and isinstance(q[5],list),"invalid moment")
            stamp=q[1]
            totals["raw"]+=1
            prior=unique.get(stamp)
            if prior is None:
                unique[stamp]=q
            elif prior!=q:
                if canonical(prior)==canonical(q):
                    totals["reordered"]+=1
                else:
                    blocked.add(stamp)
                    totals["different"]+=1
                    if prior[5]!=q[5]:
                        totals["differentValues"]+=1
        spans.append([idx,min(x[1]for x in data),max(x[1]for x in data),len(data),len(unique)-start])
    require(teams and len(unique)>0,"missing tracking")
    totals["distinct"]=len(unique)
    totals["duplicates"]=totals["raw"]-totals["distinct"]
    totals["conflicted"]=len(blocked)
    return day,teams,unique,blocked,spans,totals


def clock(z):
    return round(z*1000) if z is not None and math.isfinite(z) else -1


def pack(stamps,blocked,clubs,totals):
    d=np.zeros(len(stamps),FRAME)
    d["stamp"]=np.array(sorted(stamps),dtype=np.int64)
    d["ball"].fill(np.nan)
    d["player"].fill(np.nan)
    for j,t in enumerate(d["stamp"]):
        q=stamps[t]
        f=d[j]
        period=q[0]
        if type(period)is not int or not 1<=period<=16:
            totals["badQuarter"]+=1
            continue
        f["period"]=period
        f["clock"]=clock(q[2])
        f["shotClock"]=clock(q[3])
        if t in blocked:
            continue
        if not 0<=f["clock"]<= (720500 if period<=4 else 300500):
            totals["badClock"]+=1
            continue
        seen=set()
        valid=True
        ball=None
        people=[]
        for p in q[5]:
            require(len(p)==5,"coordinate row")
            team,actor,x,y,z=p
            if not all(isinstance(a,(float,int))and math.isfinite(a) for a in (x,y,z)):
                totals["badValue"]+=1
                continue
            if team==-1 and actor==-1:
                if ball is not None:
                    totals["extraBall"]+=1
                    valid=False
                ball=x,y,z
                continue
            if team not in clubs or type(actor) is not int or not 0<actor<2**31:
                totals["unknownPlayer"]+=1
                continue
            if actor in seen:
                totals["doublePlayer"]+=1
                valid=False
                break
            seen.add(actor)
            if not (-12<x<106 and -12<y<62):
                totals["playerOut"]+=1
                continue
            people.append((1 if team==clubs[0]else 2,actor,x,y))
        if len(people)>10:
            valid=False
            totals["extraPlayer"]+=1
        if not valid:
            totals["invalidBodies"]+=1
            continue
        if ball is None:
            totals["ballAbsent"]+=1
        elif not (-12<ball[0]<106 and -12<ball[1]<62):
            totals["ballOut"]+=1
        else:
            f["ball"]=ball
        if people:
            cols=np.array(people)
            n=len(people)
            f["team"][:n]=cols[:,0]
            f["ids"][:n]=cols[:,1]
            f["player"][:n]=cols[:,2:]
        f["available"]=True
    return d


def details(d):
    n=len(d)
    left=d["available"]
    tracked=np.isfinite(d["ball"][:,0])
    people=(d["ids"]>0).sum(axis=1)
    interval=np.diff(d["stamp"])
    neighbors=left[1:]&left[:-1]&(np.diff(d["period"])==0)
    connected=neighbors&(interval<=550)
    delta=np.diff(d["clock"])
    return dict(usable=int(left.sum()),complete=int((tracked&(people==10)).sum()),missing=int((~left).sum()),
                withBall=int(tracked.sum()),persons=int(people.sum()),quarters=np.unique(d["period"][left]).tolist(),
                begin=int(d["stamp"][0]),end=int(d["stamp"][-1]),segments=n-int(connected.sum()),
                stops=int((connected&(delta==0)).sum()),reverse=int((connected&(delta>0)).sum()),
                liveMs=int(interval[connected].sum()),disturbance=int((connected&(np.abs(delta+interval)>250)).sum()),
                gaps=int((neighbors&(interval>550)).sum()))


def verify(d,q):
    require(len(d)==q["counts"]["distinct"] and d.dtype==FRAME and np.all(np.diff(d["stamp"])>0),"chronology")
    require(q["counts"]["raw"]==len(d)+q["counts"]["duplicates"] and
            q["details"]==details(d) and sum(r[-1]for r in q["packets"])==len(d) and
            sum(r[-2]for r in q["packets"])==q["counts"]["raw"],"count conservation")
    require(np.array_equal(d["ids"]>0,np.isfinite(d["player"]).all(axis=2)) and
            np.array_equal(d["team"]>0,d["ids"]>0) and
            np.array_equal(np.isfinite(d["ball"]).all(axis=1),np.isfinite(d["ball"]).any(axis=1)),"storage layout")
    return d


def read(key,stamp,frames=True):
    meta=load(report(key))
    path=target(key)
    require(meta["code"]==stamp and meta["key"]==key and meta["payload"]==file_hash(path),"tracking identity")
    if not frames:
        return meta
    with np.load(path,allow_pickle=False) as bits:
        data=bits["ticks"]
    return meta,verify(data,meta)


def build(key,name,source,code):
    path=RAW/name
    ref=source[name]
    require(is_valid(path,ref["size"],ref["digest"]),"archive checksum")
    day,clubs,stamps,blocked,spans,counts=timeline(batches(path,key))
    data=pack(stamps,blocked,clubs,counts)
    doc=dict(code=code,key=key,file=name,source=ref["digest"],day=day,teams=list(clubs),
             packets=spans,counts=dict(counts),details=details(data))
    verify(data,doc)
    return doc,data


def run(only):
    table=games()
    source=load(OUT/"sportvu-inputs.json")
    stamp=version()
    begin=time.monotonic()
    for i,key in enumerate(only or table,1):
        if report(key).exists():
            prev=read(key,stamp,False)
            require(prev["file"]==table[key]and prev["source"]==source[table[key]]["digest"],"stale archive")
            continue
        meta,d=build(key,table[key],source,stamp)
        path=target(key)
        path.parent.mkdir(exist_ok=True,parents=True)
        temp=path.with_suffix(".partial")
        with temp.open("wb") as f:
            np.savez_compressed(f,ticks=d)
        temp.replace(path)
        meta["payload"]=file_hash(path)
        save(report(key),meta)
        if only or i%10==0 or i<=5:
            print("timeline",i,key,len(d),meta["counts"]["conflicted"],meta["details"]["complete"],
                  round(time.monotonic()-begin,2),flush=True)
    print("done",len(only or table),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("games",nargs="*")
    run(cli.parse_args().games)

