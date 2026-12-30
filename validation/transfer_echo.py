"""Adapt real external pitches and preselected clips before consulting any outcomes."""
from __future__ import annotations

import argparse
from time import monotonic

import numpy as np

from common import CACHE, HERE, OUT, file_hash, load, save, guard
from feeds import BASE
import playback
import ussf_quality as clips
import ussf_id as identities
import attack_features as f
import transfer_training as training

TAG="external-input"
LEAGUE=("J03WMX","J03WN1","J03WPY","J03WOH","J03WOY","J03WQQ","J03WR9")
METRICA=("M1","M2","M3")
ALL=(*LEAGUE,*METRICA,*clips.GROUPS)
PITCHES=("native",)
ASSIGNMENTS=("one","zero")


def version():
    return guard(TAG,[HERE/k for k in ("TRANSFER.md","transfer_training.py","transfer_echo.py",
                  "attack_features.py","feeds.py","metrica12.py","playback.py","ussf_id.py",
                  "ussf_table.py","ussf_quality.py","matchers.py")])


def signature(key,rev):
    if key not in ALL:
        raise ValueError("unknown match")
    if key in clips.GROUPS:
        paths=[clips.src.FOLDER/f"{key}-play.npz"]
    else:
        paths=[BASE/(key+".json"),BASE/(key+".npz")]
    return dict(version=rev,schema=file_hash(training.PATH),files=[file_hash(p)for p in paths])


def target(key):
    return CACHE/TAG/(key+".npz")


def record(key):
    return OUT/TAG/(key+".json")


def values(xy,team,sign,where,probes,expected):
    header=None
    matrix=[]
    active=None
    for side,v in zip(f.SIDES,(sign,-sign),strict=True):
        x,ready,names,count=f.compute(xy,team,v,side)
        header=dict(names=list(names),ballCount=count)
        if header!=expected or active is not None and not np.array_equal(active,ready):
            raise ValueError("external input has wrong layout")
        active=ready
        for j in probes:
            crop=xy[max(0,j-80):j+1]
            data,ok,_,_=f.compute(crop,team,v,side)
            if not np.allclose(data[-1],x[j],rtol=2.e-6,atol=1.e-6)or ok[-1]!=ready[j]:
                raise ValueError("external inference used excluded history")
        matrix.append(x[where])
    return np.stack(matrix),active[where]


def match(meta,expected):
    clock,period,xy=playback.selected(meta,10,False)
    team=np.array([p["side"]for p in meta["players"]])
    tick=np.floor(clock*10+1.e-6).astype("i4")
    if np.any(np.diff(tick)<=0)or np.any((np.diff(tick)!=1)&(np.diff(period)==0)):
        raise ValueError("coordinate interval changed")
    keep=tick%2==0
    cells=[]
    count=0
    spans=[]
    for half,sign in enumerate(meta["directions"],1):
        use=period==half
        data=xy[use]
        times=clock[use]
        if not len(data):
            raise ValueError("empty period")
        spans.append([float(times[0]),float(times[-1]+.1)])
        probes=np.unique(np.r_[0,1,4,10,20,40,80,np.arange(81,len(data),1969),len(data)-1])
        cells.append(values(data,team,sign,keep[use],probes,expected))
        count+=2*len(probes)
    new=np.concatenate([q[0]for q in cells],axis=1)
    ok=np.concatenate([q[1]for q in cells])
    offset=clock[keep]-tick[keep]/10
    if np.min(offset)<-1.e-6 or np.max(offset)>=.1:
        raise ValueError("incorrect timestamp")
    return (dict(clock=clock[keep],scene=period[keep],tick=tick[keep],native=new,ready=ok),
            dict(title=meta["title"],spans=spans,frames=len(xy),points=int(keep.sum()),ready=int(ok.sum()),
                 probes=int(count),offset=round(float(offset.max()),4)))


def adapt(points,flags):
    frames,_,info=identities.trajectories(points,flags,10)
    length=len(frames)
    data=np.full((length,1+info["issued"],2),np.nan)
    team=np.full(info["issued"],-1,dtype="i1")
    for j,(t,groups,b)in enumerate(frames):
        if abs(j/10-t)>1.e-6:
            raise ValueError("time mismatch")
        data[j,0]=b
        for marker,people in zip((1,0),groups,strict=True):
            for who,x,y in people:
                if team[who-1]not in (-1,marker)or np.isfinite(data[j,who,0]):
                    raise ValueError("team identity changed")
                team[who-1]=marker
                data[j,who]=[x,y]
    if np.any(team<0):
        raise ValueError("unassigned track")
    return data,team


def ussf(key,expected):
    start,end,points,flags=clips.play(key)
    shape=(clips.direction(points[start],flags[start])>=0).astype("i1")
    stream={k:[]for k in ASSIGNMENTS}
    masks=[]
    times=[]
    probes=tracks=0
    for i,(first,last)in enumerate(zip(start,end,strict=True)):
        rows=points[first:last]
        tags=flags[first:last]
        data,teams=adapt(rows,tags)
        n=len(data)
        cutoffs=[]
        if i%37==0:
            cutoffs=np.unique(np.minimum([0,10,20,40,80,n-1],n-1))
            at=n//2
            earlier,prev=adapt(rows[:at+1],tags[:at+1])
            if (not np.array_equal(earlier,data[:at+1,:len(prev)+1],equal_nan=True)
                    or not np.array_equal(prev,teams[:len(prev)])or np.isfinite(data[:at+1,len(prev)+1:]).any()):
                raise ValueError("track number changed on truncation")
            tracks+=1
        every=np.arange(0,n,2)
        ready=None
        for setting,flag in zip(ASSIGNMENTS,(1,0),strict=True):
            sides=np.where(teams==flag,"H","A")
            x,valid=values(data,sides,1,every,cutoffs,expected)
            if ready is not None and not np.array_equal(ready,valid):
                raise ValueError("clip observation change")
            ready=valid
            probes+=2*len(cutoffs)
            stream[setting].append(x)
        masks.append(ready)
        times.append(every)
    scene=np.repeat(np.arange(1,len(start)+1,dtype="i4"),list(map(len,times)))
    use=np.concatenate(masks)
    arr=dict(clock=np.concatenate(times)*.1,tick=np.arange(len(use),dtype="i4")*2,
             scene=scene,ready=use,shape=shape,duration=end-start)
    for setting,values_by_clip in stream.items():
        arr[setting]=np.concatenate(values_by_clip,axis=1)
    return arr,dict(title=key,frames=len(points),points=len(use),ready=int(use.sum()),clips=len(start),
                   probes=int(probes),ids=int(tracks),reversed=int((shape==0).sum()))


def save_input(key,expected,rev):
    sig=signature(key,rev)
    if key in clips.GROUPS:
        data,desc=ussf(key,expected)
    else:
        data,desc=match(load(BASE/(key+".json")),expected)
    path=target(key)
    path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_suffix(".temp")
    with temp.open("wb")as fp:
        np.savez(fp,**data)
    temp.replace(path)
    if sig!=signature(key,rev):
        raise ValueError("changed external data")
    save(record(key),dict(key=key,signature=sig,desc=desc,digest=file_hash(path)))


def checked(key,rev):
    doc=load(record(key))
    if doc["key"]!=key or doc["signature"]!=signature(key,rev)or doc["digest"]!=file_hash(target(key)):
        raise ValueError("mismatched input")
    return doc


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("keys",nargs="*")
    args=ap.parse_args()
    t=monotonic()
    expected=training.read()["models"]["filled"]["direct"]["header"]
    rev=version()
    for key in args.keys or ALL:
        if not record(key).is_file():
            save_input(key,expected,rev)
        q=checked(key,rev)["desc"]
        print(key,q["frames"],q["points"],q["ready"],q["probes"],round(monotonic()-t,1),flush=True)


if __name__=="__main__":
    main()

