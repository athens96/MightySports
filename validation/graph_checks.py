"""Post-analysis check. Is the event actor using the same axes as its 360 snapshot?"""
from __future__ import annotations

from collections import Counter
from math import dist
import time

import numpy as np

from common import OUT,HERE,file_hash,save,guard,load
import graph_geometry as geo
from graph_geometry import clock,final,match,snapshots,require

TAG="response-controls"
OTHER="internal-360"
STEPS=(-1000,-500,0,500,1000)
TRANSFORMS=("original","rotate","turnSwap","swap")
RULES=("press","support")


def version():
    return guard(TAG,[HERE/f for f in ("GRAPH_CHECKS.md","graph_match.py","graph_checks.py",
        "graph_geometry.py","graph_clock.py","fifa_reference.py","snapshots.py","snapshot.mjs")]+
        list(geo.WEB.glob("*.mjs")))


def receipt(game):
    return OUT/TAG/(str(game["game"])+".json")


def signature(g,ref,rev):
    return dict(source=file_hash(geo.path(g["game"])),game=g["game"],id=ref["id"],code=rev,
              view=file_hash(geo.photo(ref)),events=file_hash(match.source_paths(ref)))


def rotate(pos):
    return (105-pos[0],68-pos[1])


def flip(view):
    # Apply a single global transform to every 360 position, preserving all roles and IDs.
    return dict(freeze_frame=[dict(p,location=[120-p["location"][0],80-p["location"][1]])
                              for p in view["freeze_frame"]])


def pressure_actor(sample,views,events):
    q=views.get(sample["id"])
    empty=dict(events=1,picture=int(q is not None),actor=0,near=0,turned=0,exact=0,
               related=0,close=0,matched=0,better=0,worse=0,total=0.,totalTurned=0.)
    if not q or "location"not in sample:return empty
    actors=[p for p in q["freeze_frame"]if p["actor"]]
    if len(actors)!=1:return empty
    pos=snapshots.norm(actors[0]["location"])
    target=snapshots.norm(sample["location"])
    d=dist(pos,target)
    e=dist(rotate(pos),target)
    unlinked=[events[k]for k in sample.get("related_events",[])if k in events]
    comp=[t for t in unlinked if t["team"]["id"]!=sample["team"]["id"]and
           t["type"]["name"]=="Foul Committed"and "location"in t and sample["type"]["name"]=="Foul Won"]
    empty.update(actor=1,near=int(d<=2.),turned=int(e<=2.),exact=int(d<=.01),total=d,totalTurned=e,
                 better=int(e+.001<d),worse=int(d+.001<e))
    if len(comp)==1:
        place=snapshots.norm(comp[0]["location"])
        empty.update(related=1,close=int(dist(pos,place)<=2.),matched=int(dist(rotate(place),target)<=2.))
    return empty


def formations(snapshot,players,side):
    supplied=snapshot["freeze_frame"]
    keep=[i for i in range(22)if geo.usable(players[i])]
    positions=players[keep]
    teams=[i//11==side for i in keep]
    target=[snapshots.norm(r["location"])for r in supplied]
    labels=[r["teammate"]for r in supplied]
    result=dict(n=len(target))
    for key in TRANSFORMS:
        points=[rotate(q)for q in target]if key in ("rotate","turnSwap")else target
        ref=[not t for t in labels]if key in ("turnSwap","swap")else labels
        result[key]=len(geo.assignment(points,positions,ref,teams))
    return result


def ball_offset(times,values,at,team):
    result={}
    for ms in STEPS:
        ix=clock.nearest(times,at+ms/1000)
        flag=None
        if ix is not None:
            frame=values[ix].astype("f8")
            d=np.linalg.norm(frame[:-1]-frame[-1],axis=-1)
            good=np.isfinite(d)
            if good.any():
                j=int(np.argmin(np.where(good,d,np.inf)))
                near=d<=.01
                flag=dict(distance=float(d[j]),same=j//11==team,near=bool(near.any()),
                          own=bool(near[team*11:team*11+11].any()))
        result[str(ms)]=flag
    return result


def internal(ref):
    events={q["id"]:q for q in load(match.source_paths(ref))}
    index={q["event_uuid"]:q for q in load(geo.photo(ref))}
    return events,index


def tally(events,views):
    counts={k:Counter()for k in match.KINDS}
    for x in events.values():
        if x["period"]>4:continue
        for name in match.event_kinds(x):
            counts[name].update(pressure_actor(x,views,events))
    return counts



def stamp_inner(ref,year,rev):
    return dict(year=year,id=ref["id"],code=rev,view=file_hash(geo.photo(ref)),
                events=file_hash(match.source_paths(ref)))


def path_inner(ref):
    return OUT/OTHER/(ref["id"]+".json")


def read_inner(ref,year,rev):
    entry=load(path_inner(ref))
    require(entry["signature"]==stamp_inner(ref,year,rev),"input of snapshot check")
    return entry["counts"]


def prepare(game,ref,initial,coords,shape):
    _,links=match.read(game,ref,initial)
    _,samples=clock.read(game,coords,True)
    checks=geo.read(game,ref,shape)
    original,views=internal(ref)
    labels={r["id"]:r for r in game["candidates"]}
    rows=[]
    frames=[]
    tasks=[]
    for kind in match.KINDS:
        for left,right,_,team,other in links[kind]:
            r=labels[left]
            if not r["frames"]:continue
            c=checks[len(rows)]
            require(r["team"]==team==other and r["kind"]==kind==c["kind"]and r["period"]==c["period"],
                    "consistent order, team and match period")
            t,xy=samples[left]
            i=clock.nearest(t,r["time"])
            event=original[right]
            view=views.get(right)
            control=geo.reference(event,flip(view))if view else None
            same=None
            if view:
                same=formations(view,geo.orient(xy[i],r["flip"]),team)
                require(same["original"]==c["picture"]["teams"]["n"]and same["n"]==c["picture"]["reference"],
                        "unchanged scoring")
            if control is not None:
                tasks.append(len(rows))
                frames.append(control)
            gaps=ball_offset(t,xy,r["time"],team)
            require((gaps["0"]is not None)==(c["points"]["0"]is not None),"ball and at least one observed player")
            rows.append(dict(kind=kind,period=r["period"],actor=pressure_actor(event,views,original),
                         picture=same,rotated=None,near=gaps))
    require(len(rows)==len(checks),"all paired observations")
    return rows,frames,tasks


def evaluate(game,ref,initial,coords,shape,apply):
    rows,frames,tasks=prepare(game,ref,initial,coords,shape)
    for decision,j in zip(apply(str(game["game"]),frames),tasks,strict=True):
        if decision:
            rows[j]["rotated"]={q:decision[q]for q in RULES}
    return rows


def read(g,ref,rev):
    doc=load(receipt(g))
    require(doc["signature"]==signature(g,ref,rev),"linked check")
    return doc["records"]


def run():
    rev=version()
    initial=match.version()
    coords=clock.version()
    shape=geo.version()
    start=time.monotonic()
    with snapshots.engine()as apply:
        for g,ref in match.pairings():
            path=receipt(g)
            if not path.exists():
                sig=signature(g,ref,rev)
                rows=evaluate(g,ref,initial,coords,shape,apply)
                require(sig==signature(g,ref,rev),"changed data")
                save(path,dict(signature=sig,records=rows))
            result=read(g,ref,rev)
            print(g["game"],len(result),round(time.monotonic()-start,1),flush=True)
    for year in (2022,2023):
        for ref in match.tournament.fixtures(year).values():
            path=path_inner(ref)
            if not path.exists():
                sig=stamp_inner(ref,year,rev)
                scores=tally(*internal(ref))
                require(sig==stamp_inner(ref,year,rev),"changed events")
                save(path,dict(signature=sig,counts=scores))
            read_inner(ref,year,rev)
        print("snapshot",year,round(time.monotonic()-start,1),flush=True)
    require(rev==version(),"code differs")


if __name__=="__main__":run()
