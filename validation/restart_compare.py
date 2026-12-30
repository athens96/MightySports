"""Ball transitions by supply, with optional SET PIECE frame checks and native replay clocks."""
from __future__ import annotations
from collections import Counter
import csv
import time
import numpy as np

from common import OUT,HERE,guard,load,save,file_hash
from field_play import require
import restart_clock as rs
from restart_clock import feeds,stream,pitch_status,sequences

TAG="restart-sources"
CONDITIONS=("metrica25","metrica10","dfl25","dfl10","skill","detected")
TYPES=("event","back","all")
TITLES={"KICK OFF":"start","FREE KICK":"restart","THROW IN":"throw","CORNER KICK":"corner","PENALTY":"penalty"}


def version():
    return guard(TAG,[HERE/p for p in ("restart_compare.py","RESTART_OTHER.md","RESTART_CLOCK.md","restart_clock.py",
        "feeds.py","metrica12.py","wall_status.py","wall_stream.py","pitch_status.py","field_play.py","common.py")])


def table(key):
    if key=="M3":return feeds.METRICA/"Sample_Game_3_events.json"
    from metrica12 import location
    return location(key,"EventsData")


def marks(key):
    path=table(key)
    if key=="M3":
        for e in load(path)["data"]:
            if e["type"]["name"]!="SET PIECE":continue
            info=e["subtypes"]
            if isinstance(info,list):info=info[0]
            yield e["period"],e["start"]["frame"],e["start"]["time"],TITLES[info["name"]]
    else:
        with path.open(encoding="utf8",newline="")as f:
            for q in csv.DictReader(f):
                if q["Type"]!="SET PIECE":continue
                yield int(q["Period"]),int(q["Start Frame"]),float(q["Start Time [s]"]),TITLES[q["Subtype"].split("-")[0]]


def keys():
    result=["M1","M2"]+feeds.games()
    require(len(result)==30 and len(set(result))==30,"all declared games")
    return result


def paths(key):return OUT/TAG/(key+".json")


def stamp(key,rev):
    refs=list(stream.inputs(key))
    if key.startswith("M"):refs.append(table(key))
    if key in stream.games():refs.extend([rs.xmlfile(key),*pitch_status.paths(key)])
    return dict(game=key,code=rev,links=[file_hash(f)for f in refs])


def timeline(ball,hz):
    d,still=sequences(ball,hz)
    ok=np.isfinite(ball).all(axis=1)
    a,b=ok[:-1],ok[1:]
    index=np.flatnonzero(np.diff((~ok).astype("i1"),prepend=0,append=0)).reshape(-1,2)
    gaps=index[:,1]-index[:,0]
    long=gaps>=hz
    measured=np.isfinite(d)
    jump=np.r_[False,measured&(d>5)]
    back=np.r_[False,~a&b]
    freeze=np.r_[False,still[:-1]]
    require(gaps.sum()==(~ok).sum()and len(gaps)==int(np.count_nonzero(back))+int(not ok[-1]),"gap boundaries")
    result=dict(samples=len(ball),seen=int(ok.sum()),pairs=len(a),both=int(measured.sum()),fixed=int((d==0.).sum()),
        quiet=int((d<.1).sum()),jump=int(jump.sum()),above10=int((d>10).sum()),stopped=int(still.sum()),
        afterStill=int((jump&freeze).sum()),entered=int(back.sum()),left=int((a&~b).sum()),empty=int((~a&~b).sum()),
        gaps=len(gaps),longGaps=int(long.sum()),absentLong=int(gaps[long].sum()),longest=int(gaps.max(initial=0)))
    require(result["both"]+result["entered"]+result["left"]+result["empty"]==result["pairs"],"ordered pairs")
    return result,ok,back,jump,freeze


def bands(anchors,hz,ok,entered,jumps,after):
    centres=np.array([t for t,_ in anchors],dtype="i8")
    total=[]
    for sec in (0,1,5):
        stamps=np.arange(len(ok))
        events=np.sort(centres)
        keep=np.searchsorted(events,stamps+sec*hz,side="right")>np.searchsorted(events,stamps-sec*hz,side="left")
        total.append(dict(window=sec,ticks=int(keep.sum()),entries=int((entered&keep).sum()),jump=int((jumps&keep).sum()),
               held=int((jumps&after&keep).sum())))
    per_kind={}
    for t,kind in anchors:
        require(0<=t<len(ok),"restart stays in period")
        earlier=t>=1
        enough=t>=hz
        valid=earlier and ok[t-1]
        history=t>=hz+1
        prior=history and np.all(ok[t-hz-1:t])
        flags=per_kind.setdefault(kind,Counter())
        flags.update(n=1,seen=int(ok[t]),previous=int(earlier),before=int(valid),both=int(valid and ok[t]),
               nearby=int(entered[t]),jump=int(jumps[t]),space=int(history),visible=int(prior),
               enough=int(enough),second=int(enough and ok[t-hz]),
               held=int(after[t]),afterStill=int(jumps[t]and after[t]))
    return dict(positions=total,groups={k:dict(c)for k,c in per_kind.items()})


def observations(key,rev):
    desc,cache=stream.inputs(key)
    meta=load(desc)
    family="metrica"if key.startswith("M")else feeds.source(key)
    hz=meta["rate"]
    require(meta["key"]==key and meta["source"]==family and hz==(10 if family=="skill"else 25),"original rates")
    with np.load(cache,allow_pickle=False)as z:
        periods,t,track=z["period"],z["t"],z["xy"][:,0].astype(float)
        mask=z["seen"][:,0]if family=="skill"else None
    if family=="metrica":
        tags=list(marks(key))
        require(len(set((h,i)for h,i,s,k in tags))==len(tags),"unique first frames")
        for h,i,s,k in tags:
            require(1<=i<=len(periods)and periods[i-1]==h and abs(t[i-1]-s)<.0001,"same Metrica clock")
    if family=="dfl":
        events=rs.locations(key,meta)
        _,status=pitch_status.read(key,rev)
    results=[]
    for period in (1,2):
        subset=np.flatnonzero(periods==period)
        require(np.all(np.abs(np.diff(t[subset])*hz-1.)<1.e-5)and len(subset)==meta["halves"][period-1],"continuous half")
        blocks={}
        if family=="metrica":
            blocks["event"]=[((i-1-int(subset[0]))*40,k)for h,i,s,k in tags if h==period]
        if family=="dfl":
            blocks["event"]=[(e["time"],e["kind"])for e in events if e["period"]==period and e["kind"]!="shot"]
            state=status[period-1][:,0]
            blocks["back"]=[(int(j)*40,"back")for j in np.flatnonzero(np.diff(state)==1.)+1]
            require(set(state)<={0.,1.},"no missing state in the full halves")
        for name in (("skill","detected")if family=="skill"else(family+"25",family+"10")):
            rate=25 if name.endswith("25")else 10
            locations=track[subset]
            if hz!=rate:locations=locations[stream.grid(len(subset))]
            if name=="detected":locations[~mask[subset]]=np.nan
            total,*details=timeline(locations,rate)
            anchors={}
            for label,rows in blocks.items():
                points=[(t0*rate//1000,k)for t0,k in rows]
                anchors[label]=bands(points,rate,*details)
            results.append(dict(period=period,mode=name,counts=total,anchors=anchors))
    return results


def read(key,rev):
    q=load(paths(key))
    require(q["signature"]==stamp(key,rev),"same restart inputs")
    return q["results"]


def run():
    start=time.monotonic()
    rev=version()
    code=pitch_status.version()
    for key in keys():
        if not paths(key).exists():
            sig=stamp(key,rev)
            data=observations(key,code)
            require(sig==stamp(key,rev),"match source stable")
            save(paths(key),dict(signature=sig,results=data))
        parts=read(key,rev)
        print(key,len(parts),round(time.monotonic()-start,1),flush=True)
    require(rev==version(),"fixed experiment")


if __name__=="__main__":run()

