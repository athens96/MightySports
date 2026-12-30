"""Apply the project's wall detector to real partial histories, masking classifications."""
from __future__ import annotations
from contextlib import contextmanager
import json
import subprocess
import time

import numpy as np

from common import SOCCER,HERE,OUT,save,guard,load,file_hash
import facing
from facing import geo,clock,match,require,US,snapshots
from graph_checks import internal

TAG="wall-intervals"
GROUPS=("direct","restart","corner","open")
ARMS=("strict","loose","wide","placed")
LAST=(-2000,-1000,-500,0,500)
BEFORE=4200
GRID=np.arange(0,BEFORE+501,100,dtype=np.int64)
STATES=("window","ball","taker","range","history","missing","moving","players","yes")


def version():
    return guard(TAG,[HERE/f for f in ("WALL.md","wall.py","wall.mjs","facing.py","graph_match.py",
                "graph_geometry.py","graph_clock.py","graph_checks.py","snapshots.py","common.py")]+
         [SOCCER/"tools"/"coordinate_match.py",SOCCER/"src"/"football"/"possession.py"]+list(geo.WEB.glob("*.mjs")))


def path(g):return OUT/TAG/(str(g["game"])+".json")


def signature(g,ref,rev):
    return dict(game=g["game"],id=ref["id"],code=rev,paired=file_hash(match.path(g["game"])),
           samples=file_hash(clock.paths(g["game"])[0]),events=file_hash(match.source_paths(ref)),view=file_hash(geo.photo(ref)))


def landscape(g,series):
    first={}
    accepted=set()
    rows=sorted((r for r in g["candidates"]if r["frames"]and r["period"]<=2),key=lambda r:series[r["id"]][0][0])
    for r in rows:
        src=r["period"],r["event"]
        if src in accepted:continue
        accepted.add(src)
        t,xy=series[r["id"]]
        edge=int(t[0])+US
        if edge>=int(round(US*r["time"])):continue
        keep=t<edge
        sign=facing.early(t[keep],xy[keep,:22],r["team"])
        if sign:first.setdefault(r["period"],(edge,sign))
    return first


def ticks(stamps,times):
    i=np.searchsorted(stamps,times,side="right")-1
    keep=(i>=0)&(times-stamps[np.maximum(i,0)]<=45000)
    return np.where(keep,i,-1)


def decisions(row,series,target,first):
    t,xy=series
    start=int(round(row["time"]*US))-1000*BEFORE
    target_core=list(target)
    other=[105-target[0],68-target[1]]
    until,sign=first.get(row["period"],(start,1))
    switch=((until-start)/1000)if sign<0 else 10000
    stamps=start+GRID*1000
    picked=ticks(t,stamps)
    for when in LAST:
        use=stamps<=start+(when+BEFORE)*1000
        visible=t<=stamps[use][-1]
        if not visible.any():require((picked[use]==-1).all(),"no unseen sample")
        else:require(np.array_equal(ticks(t[visible],stamps[use]),picked[use]),"future observations changed the grid")
    result=[]
    for ms,at,j in zip(GRID.tolist(),stamps,picked,strict=True):
        if j<0:continue
        require(0<=at-t[j]<=45000,"causal tick")
        p=geo.orient(xy[j],row["flip"])
        players=[geo.player(k+1,k<11,v)for k,v in enumerate(p[:22])if geo.usable(v)]
        ball=p[22].tolist()if geo.usable(p[22])else None
        ids=[geo.identified(players,ball,radius,margin=.25)for radius in (geo.contact_radius(10),1.8,3.5)]
        ids.extend(geo.identified(players,point,3.5,margin=.25)for point in (target_core,other))
        result.append([ms,[[x[0],int(x[1]=="A"),x[7],x[8]]for x in players],ball,ids])
    return dict(ends=[ms+BEFORE for ms in LAST],samples=result,target=[target_core,other],threshold=switch)


def geometry(event,picture,kind):
    if picture is None:return None
    ball=np.array(snapshots.norm(event["location"]))
    goal=np.array([0 if ball[0]<52.5 else 105,34])
    axis=goal-ball
    if np.linalg.norm(axis)<1e-6:return None
    axis/=np.linalg.norm(axis)
    lateral=np.array([axis[1],-axis[0]])
    count=0
    defenders=0
    for p in picture:
        if p["teammate"]or (p.get("keeper")if kind=="views"else p["position"]["name"]=="Goalkeeper"):continue
        offset=np.asarray(snapshots.norm(p["location"]))-ball
        defenders+=1
        if 6<=offset@axis<=13 and abs(offset@lateral)<=4:count+=1
    return dict(row=count,seen=defenders)


def category(kind,event):
    shot=event["type"]["name"]=="Shot"
    if kind=="free_kick":return "direct"if shot else"restart"
    if kind=="corner":return "corner"
    if kind=="shot"and shot and event["shot"]["type"]["name"]=="Open Play":return "open"
    return None


def stage(g,ref,previous,clocks):
    _,links=match.read(g,ref,previous)
    _,series=clock.read(g,clocks,True)
    first=landscape(g,series)
    labels={q["id"]:q for q in g["candidates"]}
    events,pictures=internal(ref)
    tasks=[]
    lookup=[]
    ids=set()
    for name in ("free_kick","corner","shot"):
        for l,r,*_ in links[name]:
            q=labels[l]
            e=events[r]
            k=category(name,e)
            if q["period"]>2 or k is None or not q["frames"]:continue
            require(r not in ids,"disjoint control sources")
            ids.add(r)
            target=snapshots.norm(e["location"])
            tasks.append(decisions(q,series[l],target,first))
            lookup.append(dict(group=k,views=geometry(e,pictures.get(r,{}).get("freeze_frame"),"views"),
                    shot=geometry(e,e.get("shot",{}).get("freeze_frame"),"shot")))
    return lookup,tasks


@contextmanager
def engine():
    with subprocess.Popen(["node",HERE/"wall.mjs",geo.WEB],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                         text=True,encoding="utf8")as child:
        def call(key,rows):
            child.stdin.write(json.dumps(dict(key=key,batch=rows),allow_nan=False,separators=(",",":"))+"\n")
            child.stdin.flush()
            line=json.loads(child.stdout.readline())
            require(line["key"]==key and len(line["values"])==len(rows),"response batch")
            return line["values"]
        try:yield call
        finally:
            child.stdin.close()
            require(child.wait(timeout=40)==0,"JavaScript detector")


def permit(output):
    require(len(output)==len(LAST),"number of instants")
    for f in output:
        require(len(f)==len(ARMS),"number of modes")
        for reason,members,ms in f:
            require(reason in STATES and ((members==0 and ms is None and reason!="yes")or
                 3<=members<=11 and 0<=ms<=1150 and ms%100==0),"detector result")


def read(g,ref,rev):
    d=load(path(g))
    require(d["signature"]==signature(g,ref,rev),"inputs changed")
    for entry in d["records"]:permit(entry["predictions"])
    return d["records"]


def run():
    rev=version()
    original=match.version()
    coords=clock.version()
    start=time.monotonic()
    with engine()as predict:
        for g,ref in match.pairings():
            dest=path(g)
            if not dest.exists():
                sig=signature(g,ref,rev)
                rows,inputs=stage(g,ref,original,coords)
                values=predict(g["game"],inputs)
                for output,entry in zip(values,rows,strict=True):
                    permit(output)
                    entry["predictions"]=output
                require(sig==signature(g,ref,rev),"same game")
                save(dest,dict(signature=sig,records=rows))
            results=read(g,ref,rev)
            print(g["game"],len(results),round(time.monotonic()-start,1),flush=True)
    require(version()==rev,"same program")


if __name__=="__main__":run()
