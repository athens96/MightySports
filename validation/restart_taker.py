"""Read the replay clock for each annotated set play. Never provide the taker's ID or side."""
from __future__ import annotations

import csv
from collections import Counter,defaultdict
from math import dist,isfinite
import time
import numpy as np

from common import CACHE,HERE,OUT,SOCCER,guard,file_hash,load,save
from field_play import require
import playback
from playback import identified,contact_radius
import restart_compare as source
from restart_compare import feeds,rs,stream

TAG="restart-taker"
OFFSETS=(0,100,200,500,1000,2000,3000,4000,5000)
DELAYS=tuple(map(str,OFFSETS))+("first","motion")
ARMS=("base","wide","edge")
ROLES=("all","direct","restart","throw","corner","penalty","goal","start")


def version():
    return guard(TAG,[HERE/n for n in ("RESTART_TAKER.md","restart_taker.py","restart_compare.py","restart_clock.py",
          "wall_stream.py","feeds.py","metrica12.py","playback.py","field_play.py","common.py")]+
          [SOCCER/"tools"/"coordinate_match.py",SOCCER/"src"/"football"/"possession.py"])


def games():return ["M1","M2","M3",*stream.games()]


def path(key):return OUT/TAG/(key+".json")


def signature(key,rev):
    raw=source.table(key)if key.startswith("M")else rs.xmlfile(key)
    return dict(key=key,code=rev,sources=[file_hash(f)for f in (*stream.inputs(key),raw)])


def sheet(key,meta):
    if key.startswith("M"):
        if key=="M3":
            data=load(source.table(key))["data"]
            players=[(e["from"]["id"],meta["sides"][e["team"]["id"]])for e in data if e["type"]["name"]=="SET PIECE"]
        else:
            with source.table(key).open(encoding="utf8",newline="")as f:
                players=[(row["From"],{"Home":"H","Away":"A"}[row["Team"]])for row in csv.DictReader(f)
                          if row["Type"]=="SET PIECE"]
        for (h,frame,t,kind),(actor,team)in zip(source.marks(key),players,strict=True):
            require(frame*40==round(t*1000),"native frame numbers")
            yield h,frame*40,kind,actor,team
    else:
        reference=rs.locations(key,meta)
        xml=feeds.tree(rs.xmlfile(key))
        rows=(e for e in xml.iter("Event")if len(e)and e[0].tag in rs.status.GROUPS)
        for e,q in zip(rows,reference,strict=True):
            if q["kind"]=="shot":continue
            node=e[0]
            t=round(1000*(feeds.iso(e.get("EventTime"))-meta["clocks"][0]["utc"]))
            yield q["period"],t,q["kind"],node[0].get("Player"),meta["sides"][node.get("Team")]


def measure(points,hz):
    raw=points.tolist()
    p=[[j,None,None,None,None,None,None,x,y]for j,(x,y)in enumerate(raw[1:],1)if isfinite(x)]
    x,y=raw[0]
    ball=[x,y]if isfinite(x)else None
    ordinary=identified(p,ball,contact_radius(hz),margin=.25)
    large=identified(p,ball,1.8,margin=.25)
    outside=None
    if ball and -1.5<=x<=106.5 and -1.5<=y<=69.5:
        d=sorted((dist(ball,q[7:]),q[0])for q in p)
        if d and d[0][0]<=1.8 and (len(d)==1 or d[1][0]-d[0][0]>=.25):
            outside=d[0][1]
        if 0<=x<=105 and 0<=y<=68:
            require(large==outside,"unchanged inside the field")
    require(ordinary is None or ordinary==large,"nested candidate sets")
    return (ordinary,large,outside)


def advance(a,b):
    return bool(np.isfinite(b).all()and (not np.isfinite(a).all()or np.linalg.norm(b-a)>=.1))


def choose(t,features,moving,hz,ms):
    fixed=np.searchsorted(t,[ms+h for h in OFFSETS],side="right")-1
    lo=int(np.searchsorted(t,ms,"left"))
    hi=int(np.searchsorted(t,ms+5000,"right"))
    maximum=50 if hz==25 else 130
    decisions={}
    for j,h in zip(fixed,OFFSETS,strict=True):
        valid=j>=0 and ms+h-t[j]<=maximum
        for k,arm in enumerate(ARMS):
            decisions[arm,str(h)]=(int(j),features[j][k])if valid else(-1,None)
    for k,arm in enumerate(ARMS):
        for name in ("first","motion"):
            index=next((i for i in range(lo,hi)if (features[i][k]is not None if name=="first"else moving[i])),None)
            decisions[arm,name]=(-1,None)if index is None else(index,features[index][k])
    return decisions


def trial(t,xy,hz,ms):
    require(len(t)==len(xy)and np.all(np.diff(t)>0),"sample clock")
    low,high=np.searchsorted(t,[ms-300,ms+5001])
    u=t[low:high]
    x=np.round(xy[low:high].astype("f8"),3)
    values=[measure(frame,hz)for frame in x]
    change=[False]+[advance(a,b)for a,b in zip(x[:-1,0],x[1:,0],strict=True)]
    result=choose(u,values,change,hz,ms)
    prefixes={}
    for (arm,key),(index,pred)in result.items():
        if key in ("first","motion"):
            stop=(index+1 if index>=0 else len(u))
            if index>=0:require(ms<=u[index]<=ms+5000,"bounded response delay")
        else:
            limit=ms+int(key)
            stop=int(np.searchsorted(u,limit,"right"))
            require(index<stop and (index<0 or u[index]<=limit),"past or present only")
        if stop not in prefixes:prefixes[stop]=choose(u[:stop],values[:stop],change[:stop],hz,ms)
        require(prefixes[stop][arm,key]==(index,pred),"no future samples needed")
    return {k:(pred,None if pred is None else max(0,int(u[index])-ms))for k,(index,pred)in result.items()}


def inspect(key):
    meta=load(stream.inputs(key)[0])
    ids={p["key"]:i for i,p in enumerate(meta["players"],1)}
    sides={n:p["side"]for n,p in enumerate(meta["players"],1)}
    refs=list(sheet(key,meta))
    require(len(refs)==len(set((h,t)for h,t,*_ in refs)),"unique restart marks")
    records=[]
    for hz in (10,25):
        stamps,period,data=playback.selected(meta,hz,False)
        times=np.rint(stamps*1000).astype("i8")
        require(np.abs(stamps*1000-times).max(initial=0)<.001,"declared millisecond samples")
        status=defaultdict(Counter)
        for h in (1,2):
            left,right=np.searchsorted(period,[h,h+1])
            t,xy=times[left:right],data[left:right]
            for p,ms,kind,identity,team in refs:
                if p!=h:continue
                result=trial(t,xy,hz,ms)
                # Only now may the annotated actor and team be used.
                target=ids[identity]
                require(sides[target]==team and kind in ROLES and kind!="all","matching supplied roster")
                correct=result["base","0"][0]==target
                for (arm,method),(slot,delay)in result.items():
                    ok=slot==target
                    teammate=slot is not None and not ok and sides[slot]==team
                    opponent=slot is not None and sides[slot]!=team
                    for k in ("all",kind):
                        c=status[k,arm,method]
                        c.update(n=1,emitted=int(slot is not None),right=int(ok),own=int(teammate),other=int(opponent),
                            delay=delay or 0,before200=int(delay is not None and delay<=200),
                            right200=int(ok and delay<=200),none=int(slot is None),gain=int(ok and not correct),
                            loss=int(correct and not ok),steady=int(correct and ok))
        for (k,arm,method),stats in sorted(status.items()):
            records.append(dict(hz=hz,kind=k,arm=arm,method=method,**stats))
    return records


def read(key,rev):
    doc=load(path(key))
    require(doc["signature"]==signature(key,rev),"same replay sources")
    groups=doc["groups"]
    for s in groups:
        require(s["n"]==s["none"]+s["emitted"]and s["right"]==s["gain"]+s["steady"]and
                s["emitted"]==s["right"]+s["own"]+s["other"]and
                s["right200"]<=s["before200"]<=s["emitted"]and s["delay"]<=5000*s["emitted"],"actor outcomes")
    return groups


def run():
    start=time.monotonic()
    rev=version()
    for key in games():
        if not path(key).exists():
            sig=signature(key,rev)
            groups=inspect(key)
            require(sig==signature(key,rev),"source drift")
            save(path(key),dict(signature=sig,groups=groups))
        result=read(key,rev)
        print(key,len(result),round(time.monotonic()-start,1),flush=True)
    require(version()==rev,"fixed settings")


if __name__=="__main__":run()

