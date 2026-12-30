"""Quantify a fixed coordinate convention on matched events and independent 360 views."""
from __future__ import annotations

import argparse
from math import dist
import time

import numpy as np
from scipy.optimize import linear_sum_assignment

from common import HERE,OUT,CACHE,SOCCER,guard,save,load,file_hash
from coordinate_match import identified
from football.possession import contact_radius
import snapshots
import graph_clock as clock
import graph_extra as final
import graph_match as match
from samba_source import require

TAG="response-geometry"
OFFSETS=(-1000,-500,-250,0,250,500,1000)
ARMS=("strict","loose","team","recorded")
MAPPINGS=("teams","any","mirror")
DIST=2.
WEB=SOCCER/"web"


def version():
    return guard(TAG,[HERE/f for f in ("GRAPH_GEOMETRY.md","GRAPH_EXTRA.md","graph_match.py","graph_extra.py",
            "graph_clock.py","graph_geometry.py","snapshots.py","snapshot.mjs","common.py")]+
        [SOCCER/"tools"/"coordinate_match.py",SOCCER/"src"/"football"/"possession.py"]+list(WEB.glob("*.mjs")))


def path(key):
    return OUT/TAG/(str(key)+".json")


def photo(ref):
    return match.tournament.sb_path(ref["id"],"three-sixty")


def identity(game,ref,rev):
    return dict(game=game["game"],id=ref["id"],code=rev,events=file_hash(match.source_paths(ref)),
        view=file_hash(photo(ref)),source=file_hash(clock.paths(game["game"])[0]),pairs=file_hash(final.target(game)))


def orient(points,flip):
    return points.astype("f8")*np.array([1.,1. if flip else -1.])+[52.5,34.]


def usable(a):
    return 0<=a[0]<=105 and 0<=a[1]<=68


def displacements(target,t,xy,row):
    observations={}
    anchor=row["time"]
    for when in OFFSETS:
        i=clock.nearest(t,anchor+when/1000)
        value=None
        if i is not None and np.isfinite(xy[i,22]).all():
            q=orient(xy[i,22],row["flip"])
            value=dist(target,q)
        observations[str(when)]=value
    return observations


def assignment(left,right,a,b,cut=DIST):
    # Maximise cardinality first. A disallowed cell costs more than a full assignment.
    if not len(left)or not len(right):return []
    x=np.asarray(left)
    y=np.asarray(right)
    d=np.linalg.norm(x[:,None]-y[None,:],axis=2)
    possible=(d<=cut)&(np.asarray(a)[:,None]==np.asarray(b)[None,:])
    penalty=(min(len(x),len(y))+1)*(1+cut)
    i,j=linear_sum_assignment(np.where(possible,d,penalty))
    mask=possible[i,j]
    return d[i[mask],j[mask]].tolist()


def people(target,others,part):
    labels=np.array([p["teammate"]for p in target])
    points=[snapshots.norm(p["location"])for p in target]
    keep=[j for j in range(22)if usable(others[j])]
    team=[(j//11)==part for j in keep]
    provided=others[keep]
    opposite=provided.copy()
    opposite[:,1]=68.-opposite[:,1]
    results=dict(teams=assignment(points,provided,labels,team),
        any=assignment(points,provided,[0]*len(points),[0]*len(provided)),
        mirror=assignment(points,opposite,labels,team))
    require(len(results["teams"])<=len(results["any"]),"unrestricted match has fewer points")
    return dict(reference=len(points),source=len(keep),**{k:dict(n=len(v),sum=sum(v))for k,v in results.items()})


def frame(players,owner,ball):
    return dict(t=0.,scene=1,period="1",state="play",map=True,calibrated=True,
        owner=owner,p=players,b=[None,None,1,"coordinates",float(ball[0]),float(ball[1])])


def player(j,team,point):
    return [j,"H" if team else "A","player",None,None,None,None,float(point[0]),float(point[1])]


def reference(event,view):
    if view is None:return None
    frozen,_=snapshots.freeze(event,view)
    if frozen is None:return None
    rows=[player(q[0],q[1]=="H",q[-2:])for q in frozen["p"]if usable(q[-2:])]
    if not any(r[0]==frozen["owner"]for r in rows):return None
    return frame(rows,frozen["owner"],frozen["b"][-2:])


def slot(f):
    if f is None:return None
    return next(q[-2:]for q in f["p"]if q[0]==f["owner"])


def selected(points,part,target,method):
    require(method in ARMS and part in (0,1),"known selection")
    filtered=method in ("team","recorded")
    all_players=[player(j+1,j//11==part,q)for j,q in enumerate(points[:22])if usable(q)]
    candidates=[r for r in all_players if not filtered or r[1]=="H"]
    anchor=target if method=="recorded"else points[22]
    if not usable(anchor):return "ball",None
    radius=contact_radius(10)if method=="strict"else 1.8
    idx=identified(candidates,list(anchor),radius,margin=.25)
    if idx is None:return "ambiguous",None
    if (idx-1)//11!=part:return "other",None
    return "ready",frame(all_players,idx,anchor)


def sample(r,event,view,clocks):
    # Only the matched anchor and position observations are used for the program call.
    target=snapshots.norm(event["location"])
    t,xy=clocks
    i=clock.nearest(t,r["time"])
    require(i is not None and usable(target),"aligned reference")
    points=orient(xy[i],r["flip"])
    loc=points[22]
    opposite=[loc[0],68.-loc[1]]
    duration=displacements(target,t,xy,r)
    seen=duration["0"]is not None
    picture=people(view["freeze_frame"],points,r["team"])if view is not None else None
    control=reference(event,view)
    actor=slot(control)
    meta=dict(period=r["period"],kind=r["kind"],flip=r["flip"],points=duration,
           inside=bool(usable(loc)),mirror=dist(target,opposite)if seen else None,
           picture=picture,actor=control is not None,pressure=bool(event.get("under_pressure",False)))
    methods={}
    proposal={"ref":control}
    for v in ARMS:
        reason,display=selected(points,r["team"],target,v)
        guess=slot(display)
        proposal[v]=display
        methods[v]=dict(status=reason,actorError=dist(guess,actor)if guess is not None and actor is not None else None)
    meta["choices"]=methods
    return meta,proposal


def prepare(game,ref,initial,coords,sig):
    cases=final.read(game,ref,sig)
    _,links=match.read(game,ref,initial)
    _,samples=clock.read(game,coords,True)
    labels={r["id"]:r for r in game["candidates"]}
    original={x["id"]:x for x in load(match.source_paths(ref))}
    views={x["event_uuid"]:x for x in load(photo(ref))}
    items=[]
    fields=[]
    tasks=[]
    for k in match.KINDS:
        for l,r,_,side,_ in links[k]:
            row=labels[l]
            if not row["frames"]:continue
            event=original[r]
            require(row["team"]==side and row["kind"]==k and row["marked"]and "location"in event,"source location")
            one,frames=sample(row,event,views.get(r),samples[l])
            for name,f in frames.items():
                if f is not None:
                    fields.append(f)
                    tasks.append((len(items),name))
            items.append(one)
        for scope,period in zip(match.SCOPES,(2,4),strict=True):
            n=sum(r["kind"]==k and r["period"]<=period for r in items)
            require(n==cases["summary"][scope][k]["ready"]["alignedWindow"],"same matched episodes")
    return items,fields,tasks


def recommendations(items,evaluated,tasks):
    for r in items:
        r["reports"]={n:None for n in ("ref",*ARMS)}
    for decision,(i,k)in zip(evaluated,tasks,strict=True):
        if decision is not None:
            out={q:decision[q]for q in ("press","support","nearest","close","count")}
            items[i]["reports"][k]=out
    return items


def read(game,ref,rev):
    data=load(path(game["game"]))
    require(data["signature"]==identity(game,ref,rev),"geometry version")
    return data["records"]


def run(keys):
    rev=version()
    sig=final.version()
    original=match.version()
    native=clock.version()
    began=time.monotonic()
    with snapshots.engine()as apply:
        for game,ref in match.pairings():
            key=game["game"]
            if keys and key not in keys:continue
            dest=path(key)
            if not dest.exists():
                stamp=identity(game,ref,rev)
                records,fields,tasks=prepare(game,ref,original,native,sig)
                recommendations(records,apply(str(key),fields),tasks)
                require(stamp==identity(game,ref,rev),"unchanged references")
                save(dest,dict(signature=stamp,records=records))
            rows=read(game,ref,rev)
            print(key,len(rows),sum(bool(t["picture"])for t in rows),round(time.monotonic()-began,2),flush=True)
    require(rev==version(),"unchanged geometry")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--game",action="append",type=int)
    args=cli.parse_args()
    run(args.game)

