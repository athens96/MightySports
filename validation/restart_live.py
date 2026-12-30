"""Unprompted restart retrieval. No clock, state labels or actor references during detection."""
from __future__ import annotations

from collections import Counter,defaultdict
from dataclasses import dataclass
from math import hypot,isfinite
import numpy as np

from common import HERE,SOCCER,OUT,guard,load,save,file_hash
from field_play import require
import restart_taker as rt
from restart_taker import playback,rs,source,stream

TAG="restart-live"
QUERIES=("raw","earlier","linked")
WINDOWS=(500,2000,5000)
MODES=("all","named")
KINDS=("corner","throw","penalty","goal","restart","start")
METRICS=("time","team","actor","kind","both")
CODE=("RESTART_LIVE.md","restart_live.py","restart_taker.py","restart_compare.py",
       "restart_clock.py","field_play.py","feeds.py","metrica12.py","common.py",
       "wall_status.py","wall_stream.py","playback.py")


def version():
    return guard(TAG,[HERE/n for n in CODE]+[SOCCER/"tools"/"coordinate_match.py",SOCCER/"src"/"football"/"possession.py"])


def path(key):return OUT/TAG/(key+".json")


def manifest(key,rev):
    inputs=list(stream.inputs(key))
    if key.startswith("M"):inputs.append(source.table(key))
    if key in stream.games():inputs.extend([rs.xmlfile(key),*rs.paths(key)])
    return dict(code=rev,key=key,inputs=[file_hash(p)for p in inputs])


def location(point):
    x,y=point
    if not (-1.5<=x<=106.5 and -1.5<=y<=69.5):return "unknown"
    depth=min(x,105.-x)
    lateral=min(y,68.-y)
    if hypot(depth,lateral)<=3.:return "corner"
    if abs(lateral)<=1.5:return "throw"
    if hypot(x-52.5,y-34.)<=2.:return "start"
    if hypot(depth-11.,y-34.)<=1.5:return "penalty"
    if depth<=6.5 and abs(y-34.)<=10.16:return "goal"
    return "restart"


@dataclass(frozen=True)
class Signal:
    tick:int
    ms:int
    actor:int|None
    kind:str
    absent:bool


@dataclass(frozen=True)
class Label:
    ms:int|None
    actor:int
    kind:str


def detect(ms,xy,hz):
    """Each nonzero decision uses at most hz+1 prior observations in the same period."""
    require(hz in (10,25)and len(xy)==len(ms)and np.all(np.diff(ms)>0),"sample clock")
    if len(ms)<=hz:return []
    ball=np.round(xy[:,0].astype(float),3)
    good=np.isfinite(ball).all(axis=1)
    # Deltas on the 1mm grid. Avoid floating point changes across the 100mm boundary.
    mm=np.rint(np.where(good[:,None],ball,0.)*1000.).astype("i8")
    require(np.abs(mm).max(initial=0)<10**8,"millimetre coordinate range")
    dsq=np.sum(np.diff(mm,axis=0)**2,axis=1)
    fixed=good[1:]&good[:-1]&(dsq==0)
    count_fixed=np.r_[0,np.cumsum(fixed)]
    count_seen=np.r_[0,np.cumsum(good)]
    empty=np.zeros(len(ms),bool)
    moves=empty.copy()
    empty[hz:]=good[hz:]&(count_seen[hz:-1]==count_seen[:-(hz+1)])
    moves[hz+1:]=(good[hz+1:]&(dsq[hz:]>=10000)&(count_fixed[hz:-1]-count_fixed[:-(hz+1)]==hz))
    require(not np.any(empty&moves),"disjoint causes")
    signals=[]
    for i in np.flatnonzero(empty|moves):
        frame=np.round(xy[i].astype(float),3)
        pick=rt.measure(frame,hz)[-1]
        signals.append(Signal(int(i),int(ms[i]),pick,location(ball[i]),bool(empty[i])))
    return signals


def checked(ms,xy,hz):
    flags=detect(ms,xy,hz)
    for n in (len(ms)//3,2*len(ms)//3,len(ms)-1):
        require(detect(ms[:n],xy[:n],hz)==[f for f in flags if f.tick<n],"prefix restart predictions")
    return flags


def align(observed,expected,limit):
    """Maximum count, then minimum absolute error. Noncrossing is optimal for time-only costs."""
    order=lambda xs:sorted((t,i)for i,t in enumerate(xs)if t is not None)
    obs,ref=order(observed),order(expected)
    m,n=len(obs),len(ref)
    dp=[[(0,0)]*(n+1)for _ in range(m+1)]
    move=[bytearray(n+1)for _ in range(m+1)]
    for a,(x,_)in enumerate(obs,1):
        for b,(y,_)in enumerate(ref,1):
            best=dp[a-1][b]
            if dp[a][b-1]>best:
                best=dp[a][b-1]
                move[a][b]=1
            d=abs(x-y)
            if d<=limit:
                count,cost=dp[a-1][b-1]
                option=count+1,cost-d
                if option>best:
                    best=option
                    move[a][b]=2
            dp[a][b]=best
    pairs={}
    i,j=m,n
    while i*j:
        step=move[i][j]
        if step==2:
            pairs[obs[i-1][1]]=ref[j-1][1]
        if step!=0:j-=1
        if step!=1:i-=1
    distances=[abs(observed[a]-expected[b])for a,b in pairs.items()]
    require(len(pairs)==len(set(pairs.values()))and max(distances,default=0)<=limit and
            dp[m][n]==(len(pairs),-sum(distances)),"one-to-one timing optimum")
    return pairs


def mark(calls,targets,sides,window):
    pairs=align([a.ms for a in calls],[b.ms for b in targets],window)
    inv={j:i for i,j in pairs.items()}
    tally=defaultdict(Counter)
    for j,target in enumerate(targets):
        y=target.kind
        for key in ("all",y):
            tally[key].update(ref=1,available=int(target.ms is not None))
        if j not in inv:continue
        s=calls[inv[j]]
        error=s.ms-target.ms
        right=s.actor==target.actor
        team=sides.get(s.actor)==sides[target.actor]
        same=s.kind==y
        for key in ("all",y):
            tally[key].update(time=1,named=int(s.actor is not None),actor=int(right),team=int(team),kind=int(same),
                   both=int(right and same),absError=abs(error),signedError=error,early=int(error<0),
                   late=int(error>0),missing=int(s.absent),held=int(not s.absent))
    # For each true category use time/actor as conditional hits. Predicted
    # classes provide denominators for "kind" and "both" only.
    for s in calls:
        tally["all"]["calls"]+=1
        tally[s.kind]["calls"]+=1
    for k,t in tally.items():
        require(t["ref"]>=t["available"]>=t["time"]>=t["named"]>=t["team"]>=t["actor"]>=t["both"]
            and t["calls"]>=t["kind"]>=t["both"]and t["time"]>=t["kind"]
            and t["missing"]+t["held"]==t["time"],"score populations")
        if k=="all":require(t["calls"]>=t["time"],"signals sufficient")
    return tally



def unseen(key,meta,seen,hz):
    times,period,data=playback.selected(meta,hz,seen)
    ticks=np.rint(times*1000).astype("i8")
    require(np.abs(times*1000-ticks).max(initial=0)<.001 and len(set(period))==2,"two halves on millisecond clock")
    output={}
    volume=[]
    for h in (1,2):
        lo,hi=np.searchsorted(period,[h,h+1])
        t,xy=ticks[lo:hi],data[lo:hi]
        require(len(t)>hz and np.all(period[lo:hi]==h),"one half")
        flags=checked(t,xy,hz)
        output[h]=flags
        volume.append(dict(part=h,hz=hz,seen=seen,samples=len(t),elapsed=int(t[-1]-t[0]),total=len(flags),
           gaps=sum(p.absent for p in flags),named=sum(p.actor is not None for p in flags),
           fromGap=sum(p.absent and p.actor is not None for p in flags),
           observed=int(np.isfinite(xy[:,0,0]).sum())))
    return output,volume


def references(key,meta,sides,rev):
    ids={p["key"]:n for n,p in enumerate(meta["players"],1)}
    refs=list(rt.sheet(key,meta))
    require(len(refs)==len(set((h,t)for h,t,*_ in refs)),"unique marks")
    adjusted=rs.read(key,rev)if key.startswith("J")else None
    for h in (1,2):
        original=[]
        aligned=[]
        offsets=[x for x in adjusted[h-1]["items"]if x["kind"]!="shot"]if adjusted else []
        for p,t,kind,who,team in refs:
            if p!=h:continue
            actor=ids[who]
            label="restart"if kind=="direct"else kind
            require(sides[actor]==team and label in KINDS,"actor belongs to recorded side")
            if adjusted:
                q=offsets[len(original)]
                require(q["kind"]==kind,"unchanged input order")
                delta=q["gap"]
                aligned.append(Label(t+delta if delta is not None else None,actor,label))
            original.append(Label(t,actor,label))
        yield h,"raw",original
        yield h,"earlier",[Label(k.ms-15000,k.actor,k.kind)for k in original]
        if adjusted:
            require(len(offsets)==len(original),"all adjusted or retained as missing")
            yield h,"linked",aligned


def inspect(key,rev):
    meta=load(stream.inputs(key)[0])
    sides={n:p["side"]for n,p in enumerate(meta["players"],1)}
    pools={}
    volume=[]
    rows=[]
    reference=key.startswith(("J","M"))
    for hz,seen in ([(10,False),(25,False)]if reference else [(10,False),(10,True)]):
        predictions,pieces=unseen(key,meta,seen,hz)
        volume.extend(pieces)
        if reference:pools[hz]=predictions
    if reference:
        for h,clock,targets in references(key,meta,sides,rev):
            for hz,parts in pools.items():
                for mode in MODES:
                    emitted=[s for s in parts[h]if mode=="all"or s.actor is not None]
                    for window in WINDOWS:
                        result=mark(emitted,targets,sides,window)
                        for label,c in sorted(result.items()):
                            rows.append(dict(part=h,hz=hz,window=window,clock=clock,mode=mode,label=label,**c))
    return dict(volume=volume,rows=rows)


def read(key,rev):
    data=load(path(key))
    require(data["signature"]==manifest(key,rev),"live trial changed")
    return data


def run():
    rev=version()
    anchors=rs.version()
    totals=defaultdict(Counter)
    for key in source.keys():
        where=path(key)
        if not where.exists():
            sig=manifest(key,rev)
            parts=inspect(key,anchors)
            require(sig==manifest(key,rev),"stable game and reference")
            save(where,dict(signature=sig,**parts))
        result=read(key,rev)
        print(key,sum(q["total"]for q in result["volume"]if not q["seen"]and q["hz"]==10))
        for q in result["rows"]:
            if q["clock"]=="earlier"or q["label"]!="all"or (q["window"],q["hz"],q["mode"])!=(2000,10,"all"):continue
            totals[key[0],q["clock"]].update({k:q.get(k,0)for k in ("calls","ref","available",*METRICS)})
    for k,c in totals.items():print(k,dict(c),flush=True)
    require(totals["M","raw"]["ref"]==247 and totals["J","raw"]["ref"]==659 and
       totals["J","linked"]["available"]==655 and version()==rev,"expected full populations")


if __name__=="__main__":run()

