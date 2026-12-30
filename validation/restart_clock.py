"""Discontinuities of the tracking provider's ball, independent of score or observed speed."""
from __future__ import annotations

import numpy as np

from common import load,file_hash,save,guard,HERE,OUT,CACHE
from field_play import require
import wall_status as status
from wall_status import pitch_status,feeds,stream

TAG="restart-motion"
STATES=("active","inactive","out","back","unknown")
EVENTS=("direct","restart","corner","goal","throw","penalty","shot")
LIMIT=8000
RATES=(25,10)


def version():
    return guard(TAG,[HERE/k for k in ("RESTART_CLOCK.md","restart_clock.py","wall_stream.py","wall_status.py",
        "pitch_status.py","common.py","field_play.py","feeds.py")])


def xmlfile(key):
    return feeds.singleton(feeds.DFL,"*03_02*"+key+".xml")


def paths(key):return OUT/TAG/(key+".json"),CACHE/TAG/(key+".json")


def signature(key,rev):
    parts=[xmlfile(key),*stream.inputs(key),*pitch_status.paths(key),*stream.paths(key)]
    return dict(game=key,code=rev,files=[file_hash(f)for f in parts])


def sequences(xy,hz):
    n=len(xy)
    ok=np.isfinite(xy).all(axis=1)
    d=np.linalg.norm(np.diff(xy,axis=0),axis=1)
    equal=np.isfinite(d)&(d==0.)
    unchanged=np.r_[0,np.cumsum(equal)]
    still=np.zeros(n,dtype=bool)
    if n>hz:still[hz:]=unchanged[hz:]-unchanged[:-hz]==hz
    require(len(d)==n-1 and np.array_equal(np.isfinite(d),ok[1:]&ok[:-1]),"adjacent observations only")
    return d,still


def partition(ball,states,hz):
    if hz==10:
        slots=stream.grid(len(ball))
        ball,states=ball[slots],states[slots]
    before,after=states[:-1],states[1:]
    take=[(before==a)&(after==b)for a,b in ((1,1),(0,0),(1,0),(0,1))]
    take.append((before<0)|(after<0))
    d,still=sequences(ball,hz)
    jump=(d>5.)&np.isfinite(d)
    frozen=still[:-1]
    require(np.all(np.asarray(take).sum(axis=0)==1),"state transitions")
    by_state={}
    for code,mask in zip(STATES,take,strict=True):
        good=mask&np.isfinite(d)
        v=d[good]
        out=dict(n=int(mask.sum()),usable=len(v),fixed=int((v==0).sum()),quiet=int((v<.1).sum()),
                 stopped=int((good&frozen).sum()),above2=int((v>2).sum()),above5=int((v>5).sum()),
                 above10=int((v>10).sum()),afterStill=int((mask&frozen&jump).sum()),
                 changed=int((jump&mask).sum())if code in ("out","back")else 0)
        require(out["afterStill"]<=out["above5"]<=out["above2"]<=out["usable"]<=out["n"],"step counts")
        by_state[code]=out
    return by_state


def locations(key,meta):
    data=feeds.tree(xmlfile(key))
    reference=status.labels(key)
    require(meta["pitch"]==[105.,68.],"standardised event origin")
    records=[]
    for e in data.iter("Event"):
        if not len(e)or e[0].tag not in status.GROUPS:continue
        period,kind,times=reference[len(records)]
        half,offset=status.locate(feeds.iso(e.get("EventTime")),meta["clocks"])
        require((half,offset)==(period,times["feed"])and
                (kind==status.GROUPS[e[0].tag]or (kind=="direct" and e[0].tag=="FreeKick")),"same ordered actions")
        point=[float(e.get("X-Position")),68.-float(e.get("Y-Position"))]
        require(0<=point[0]<=105 and 0<=point[1]<=68,"declared field")
        records.append(dict(period=half,kind=kind,time=offset,point=point))
    require(len(records)==len(reference),"full annotation scope")
    return records


def unique_low(line):
    if not len(line):return None
    j=int(line.argmin())
    return j if line[j]<=LIMIT and np.count_nonzero(line==line[j])==1 else None


def connect(left,right):
    matrix=np.abs(np.asarray(left,dtype="i8")[:,None]-np.asarray(right,dtype="i8"))
    fwd=[unique_low(r)for r in matrix]
    bwd=[unique_low(r)for r in matrix.T]
    matches={i:j for i,j in enumerate(fwd)if j is not None and bwd[j]==i}
    require(len(matches)==len(set(matches.values())),"without replacement")
    return matches


def describe(ball,state,still,q,t,screen):
    if t<0 or t>=len(ball):return None
    v=ball[t]
    valid=np.isfinite(v).all()
    def gap(x,y):
        return float(np.linalg.norm(x-y))if np.isfinite(x).all()and np.isfinite(y).all()else None
    flip=[q[0],68.-q[1]]
    value=gap(v,q)
    jump=gap(v,ball[t-1])if t else None
    index=t*40//100
    wall=screen[:,index,:].tolist()if index<screen.shape[1]else None
    return dict(status=int(state[t]),stationary=bool(still[t]),gap=value,reversed=gap(v,flip),
                jump=jump,valid=bool(valid),visible=wall)


def links(events,ball,states,screen):
    _,still=sequences(ball,25)
    transitions=np.flatnonzero((states[1:]==1)&(states[:-1]==0))+1
    records=[]
    for probes in (False,True):
        group=[q for q in events if (q["kind"]=="shot")==probes]
        pairs=connect([e["time"]for e in group],40*transitions)
        for i,e in enumerate(group):
            tick=int(transitions[pairs[i]])if i in pairs else None
            def watch(t):return describe(ball,states,still,e["point"],t,screen)
            j=e["time"]//40
            entry=dict(kind=e["kind"],gap=None,record=watch(j),before=watch(j-25))
            # For the board counterfactual use the latest 10Hz tick at the exact event time.
            # A 25Hz tick may precede it by 20ms even though the event has already reached the next tenth.
            entry["record"]["visible"]=screen[:,e["time"]//100,:].tolist()
            if tick is not None:
                entry.update(gap=tick*40-e["time"],last=watch(tick-1),onset=watch(tick),ahead=watch(tick-25))
                require(abs(entry["gap"])<=LIMIT and entry["last"]["status"]==0 and entry["onset"]["status"]==1,
                        "inactive to active")
            records.append(entry)
    return len(transitions),records


def inspect(key,score_rev,truth_rev):
    _,display=stream.read(key,score_rev)
    _,truth=pitch_status.read(key,truth_rev)
    meta,track=stream.inputs(key)
    rows=locations(key,load(meta))
    with np.load(track,allow_pickle=False)as f:
        observations,period=f["xy"][:,0,:].astype(float),f["period"]
    parts=[]
    for h in (1,2):
        ball=observations[period==h]
        states=truth[h-1][:,0]
        records=[q for q in rows if q["period"]==h]
        require(len(ball)==len(states)and np.array_equal(np.isfinite(ball).all(axis=1),states>=0),"same samples")
        n,refs=links(records,ball,states,display[h-1])
        summary={str(hz):partition(ball,states,hz)for hz in RATES}
        require(n==summary["25"]["back"]["n"]and len(refs)==len(records),"all restarts and slots")
        parts.append(dict(half=h,results=summary,items=refs))
    return parts


def read(key,rev):
    receipt,data=paths(key)
    d=load(receipt)
    require(signature(key,rev)==d["signature"]and file_hash(data)==d["hash"],"unchanged inputs")
    return load(data)


def run():
    current=version()
    score_rev=stream.version()
    truth_rev=pitch_status.version()
    for key in stream.games():
        doc,data=paths(key)
        if not doc.exists():
            sig=signature(key,current)
            values=inspect(key,score_rev,truth_rev)
            require(sig==signature(key,current),"game unchanged")
            save(data,values)
            save(doc,dict(signature=sig,hash=file_hash(data)))
        q=read(key,current)
        print(key,sum(len(p["items"])for p in q))
    require(current==version(),"same program")


if __name__=="__main__":run()

