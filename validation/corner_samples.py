"""One context per real corner. Keep all keys and coordinates in the private scratch area."""
from __future__ import annotations
from collections import Counter
import time
import numpy as np

from common import HERE,OUT,CACHE,guard,file_hash,save,load
import wall
import wall_stream as stream
import wall_status as league
import graph_match as match
import graph_clock as clock
import graph_geometry as geo
import feeds
import corner_events
import corner_front as front
from corner_front import require

TAG="corner-observation"
STOPS=("GoalKick","ThrowIn","FreeKick","CornerKick","KickOff","Penalty")


def version():
    return guard(TAG,[HERE/f for f in ("CORNER_REVIEW.md","corner_samples.py","corner_front.py","corner_events.py",
                   "wall.py","wall_stream.py","wall_status.py","feeds.py","facing.py","graph_clock.py",
                   "graph_match.py","graph_geometry.py","snapshots.py","field_play.py","common.py")])


def inputs():
    return [(str(g["game"]),g,ref)for g,ref in match.pairings()]+[(k,None,None)for k in stream.games()]


def paths(key):
    return OUT/TAG/(key+".json"),CACHE/TAG/(key+".json")


def event_sheet(key):
    return feeds.singleton(feeds.DFL,"*03_02*"+key+".xml")


def signature(key,g,ref,rev):
    if g is None:files=[event_sheet(key),*stream.inputs(key)]
    else:files=[match.source_paths(ref),match.path(g["game"]),*clock.paths(g["game"]),match.table.TARGET]
    return dict(key=key,code=rev,hashes=[file_hash(f)for f in files])


def emit(token,views,true_flag,short,shot):
    return dict(key=token,targets=dict(short=short,shot=shot),
        inputs=[row["features"]["inputs"]if row["features"]else None for row in views],
        diagnostics=front.monitor(views,true_flag))


def world(g,ref,paired,observed):
    summary,connections=match.read(g,ref,paired)
    _,records=clock.read(g,observed,True)
    order={e["id"]:e for e in g["candidates"]}
    first=wall.landscape(g,records)
    table=load(match.source_paths(ref))
    ids={q["id"]:i for i,q in enumerate(table)}
    require(len(ids)==len(table),"unique shot and pass events")
    labels=set()
    grouped=[]
    for token,uid,*_ in connections["corner"]:
        q=order[token]
        if q["period"]>2 or not q["frames"]:continue
        require(uid not in labels and q["kind"]=="corner","unique matched corner")
        labels.add(uid)
        t,p=records[token]
        centre=round(q["time"]*clock.US)
        x=geo.orient(p,q["flip"])
        k=q["team"]
        rows=front.windows(t-centre,x[:,11*k:11*(k+1)],x[:,11*(1-k):11*(2-k)],x[:,22])
        # Only now expose the event positions and labels.
        e=corner_events.extract(table,ids[uid])
        require(q["period"]==e["period"]and ref["codes"][k]==table[ids[uid]]["team"]["id"],"same team")
        edge,sign=first.get(q["period"],(centre,1))
        flag=np.asarray(e["start"])
        if sign<0 and edge<=centre:flag=[105,68]-flag
        grouped.append(((q["period"],centre),emit(uid,rows,flag,e["distance"]is not None and e["distance"]<=15,e["soon"])))
    # The post-hoc control intentionally moves to the next corner by actual game order.
    grouped.sort(key=lambda e:e[0])
    require(len(grouped)==summary["regular"]["corner"]["ready"]["alignedWindow"],"consistent graph coverage")
    return dict(source="cup",split=g["split"],teams=ref["codes"],rows=[v for _,v in grouped])


def within(plays,stamp,target):
    for t,kind,side in plays:
        if t<=stamp:continue
        if t>stamp+10000 or kind in STOPS:return False
        if kind=="ShotAtGoal"and side==target:return True
    return False


def german(key):
    cfg,data=stream.inputs(key)
    meta=load(cfg)
    require(meta["adapter"]==file_hash(HERE/"feeds.py")and meta["rate"]==25,"same tracking adapter")
    xml=feeds.tree(event_sheet(key))
    corners=[]
    actions={1:[],2:[]}
    for e in xml.iter("Event"):
        if not len(e)or e[0].tag not in (*STOPS,"ShotAtGoal"):continue
        name=e[0].tag
        stamp=feeds.iso(e.get("EventTime"))
        halves=[c for c in meta["clocks"]if -.001<=stamp-c["utc"]<=(c["last"]-c["first"])/25+.001]
        if not halves:
            require(name=="KickOff","only kickoffs may precede the clock")
            continue
        h,t=league.locate(stamp,meta["clocks"])
        s=e[0].get("Team")
        actions[h].append((t,name,s))
        if name=="CornerKick":corners.append((h,t,s,e))
    result=[]
    with np.load(data,allow_pickle=False)as f:
        period,x=f["period"],f["xy"]
    tags=np.array(["B"]+[p["side"]for p in meta["players"]])
    for h in (1,2):
        xy=x[period==h]
        times=40000*np.arange(len(xy),dtype="i8")
        plays=sorted(actions[h],key=lambda k:k[0])
        for _,ms,club,e in sorted((r for r in corners if r[0]==h),key=lambda v:v[1]):
            centre=1000*ms
            start,stop=np.searchsorted(times,[centre-4_000_000,centre+3_000_000])
            pos=xy[start:stop]
            side=meta["sides"][club]
            view=front.windows(times[start:stop]-centre,pos[:,tags==side],pos[:,tags==("H"if side=="A"else"A")],pos[:,0])
            # Axis normalization belongs to the reference diagnostic only.
            marker=[float(e.get("X-Position")),68.-float(e.get("Y-Position"))]
            require(marker[0]in (0.,105.)and marker[1]in (0.,68.)and
                    (marker[0]==105.)==((meta["directions"][h-1]==1)==(side=="H")),"corner origin and half")
            short=e[0].get("TargetArea")=="short"
            result.append(emit(e.get("EventId"),view,marker,short,within(plays,ms,club)))
    return dict(source="dfl",split="dfl",teams=list(meta["sides"]),rows=result)


def get(key,g,ref,rev):
    record,values=paths(key)
    d=load(record)
    require(d["signature"]==signature(key,g,ref,rev)and file_hash(values)==d["hash"],"unchanged corner inputs")
    content=load(values)
    require(d["n"]==len(content["rows"])and len(content["teams"])==len(set(content["teams"]))==2,"one count per event")
    return dict(game=key,**content)


def run():
    start=time.monotonic()
    rev=version()
    pair=match.version()
    observed=clock.version()
    totals=Counter()
    for key,g,ref in inputs():
        record,values=paths(key)
        if not record.exists():
            sig=signature(key,g,ref,rev)
            result=world(g,ref,pair,observed)if g is not None else german(key)
            require(sig==signature(key,g,ref,rev),"stable inputs")
            save(values,result)
            save(record,dict(signature=sig,hash=file_hash(values),n=len(result["rows"])))
        output=get(key,g,ref,rev)
        totals[output["source"]]+=len(output["rows"])
        print(key,len(output["rows"]),round(time.monotonic()-start,2),flush=True)
    require(rev==version()and totals==dict(cup=529,dfl=57),"all 71 games")


if __name__=="__main__":run()

