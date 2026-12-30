"""Post-hoc direction check. Freeze a period's bearing from early player positions only."""
from __future__ import annotations
from collections import Counter
from math import dist
import time

import numpy as np

from common import OUT,HERE,load,save,file_hash,guard
from graph_checks import geo,clock,match,snapshots,internal,require,rotate

TAG="response-bearing"
TREATMENTS=("original","first","x","individual")
VIEWS=("ref","rotated")
US=clock.US


def version():
    return guard(TAG,[HERE/n for n in ("FACING.md","facing.py","graph_checks.py","graph_geometry.py","graph_match.py",
          "graph_clock.py","snapshots.py","snapshot.mjs","common.py")]+list(geo.WEB.glob("*.mjs")))


def path(game):
    return OUT/TAG/(str(game["game"])+".json")


def signature(g,ref,rev):
    return dict(code=rev,source=file_hash(geo.path(g["game"])),event=file_hash(match.source_paths(ref)),
                location=file_hash(geo.photo(ref)),game=g["game"],id=ref["id"])


def early(t,players,side):
    require(side in (0,1) and players.shape==(len(t),22,2),"direction inputs")
    z=players[t<t[0]+US].astype("f8").reshape(-1,2,11,2)
    inside=clock.inside(z)
    people=inside.sum(axis=2)
    legal=(people.min(axis=1)>=8)
    if legal.sum()<15:return 0
    totals=np.where(inside,z[:,:,:,0],0.).sum(axis=2)
    means=totals[legal]/people[legal]
    average=float(np.median(means[:,1-side]-means[:,side]))
    if abs(average)<3.:return 0
    return -1 if average<0 else 1


def bearing(events):
    first={}
    ordered=sorted(events,key=lambda e:e["end"])
    ids=set()
    repeats=0
    for v in ordered:
        key=v["period"],v["src"]
        if key in ids:
            repeats+=1
            continue
        ids.add(key)
        if v["sign"]:first.setdefault(v["period"],(v["end"],v["sign"]))
    chosen={}
    vote=Counter(events=len(ids),repeated=repeats,n=len(ordered),halves=len(set(q["period"]for q in ordered)),
                 reversed=sum(v==-1 for _,v in first.values()),locked=len(first),positive=0,negative=0,empty=0,
                 initial=0,used=0,both=0,opposed=0)
    for v in ordered:
        end,decision=first.get(v["period"],(None,0))
        base=decision if end is not None and end<=v["at"]else 0
        sign=v["sign"]
        vote.update(dict(positive=int(sign==1),negative=int(sign==-1),empty=int(not sign),
                initial=int(base==-1),used=int(base!=0),both=int(bool(base and sign)),opposed=int(sign*base<0)))
        chosen[v["key"]]={k:sign<0 if k=="individual"else bool(k!="original"and base<0)for k in TREATMENTS}
    require(len(chosen)==len(events),"one estimate per window")
    return dict(vote),chosen


def assess(labels,series):
    decisions=[]
    for r in labels:
        t,xy=series[r["id"]]
        stamp=int(round(r["time"]*US))
        limit=int(t[0])+US
        h=0
        if limit<stamp:
            h=early(t,xy[:,:22],r["team"])
            cut=t<limit
            require(h==early(t[cut],xy[cut,:22],r["team"]),"prefix invariant")
        decisions.append(dict(src=r["event"],period=r["period"],key=r["id"],at=stamp,end=limit,sign=h))
    return bearing(decisions)


def apply(points,method,turn):
    require(method in TREATMENTS,"direction policy")
    if not turn:return points
    q=points.copy()
    q[:,0]=105.-q[:,0]
    if method!="x":q[:,1]=68.-q[:,1]
    return q


def photo(view,points,team):
    if view is None:return {}
    visible=view["freeze_frame"]
    xy=[snapshots.norm(p["location"])for p in visible]
    side=[r["teammate"]for r in visible]
    keep=[j for j in range(22)if geo.usable(points[j])]
    others=points[keep]
    teams=[j//11==team for j in keep]
    return {key:len(geo.assignment(xy if key=="ref"else [rotate(p)for p in xy],others,side,teams))for key in VIEWS}


def analyze(g,ref,initial,shape,clocks,decide):
    _,times=clock.read(g,clocks,True)
    labels={r["id"]:r for r in g["candidates"]if r["frames"]}
    vote,policy=assess(labels.values(),times)
    vote["short"]=sum(int(times[r["id"]][0][0])+US>=int(round(r["time"]*US))for r in labels.values())
    # The matching event documents are only loaded after all direction choices have been made.
    _,pairs=match.read(g,ref,initial)
    events,views=internal(ref)
    previous=geo.read(g,ref,shape)
    tasks=[]
    inputs=[]
    results=[]
    for k in match.KINDS:
        for l,r,_,side,same in pairs[k]:
            if l not in labels:continue
            row=labels[l]
            old=previous[len(results)]
            require(side==same and row["kind"]==k==old["kind"] and row["period"]==old["period"],"fixed links")
            t,xy=times[l]
            i=clock.nearest(t,row["time"])
            target=snapshots.norm(events[r]["location"])
            points=geo.orient(xy[i],row["flip"])
            prev=old["reports"]["strict"]
            sample=dict(kind=k,period=row["period"],conditions={},expected={h:prev[h]for h in ("press","support")}if prev else None)
            for method in TREATMENTS:
                turn=policy[l][method]
                pos=apply(points,method,turn)
                result=photo(views.get(r),pos,side)
                error=dist(pos[22],target)if np.isfinite(pos[22]).all()else None
                status,f=geo.selected(pos,side,target,"strict")
                baseline=old["choices"]["strict"]["status"]
                sample["conditions"][method]=dict(turn=turn,distance=error,pairs=result,
                   selectionChange=status!=baseline,available=status=="ready",report=None)
                if method=="original":
                    require(status==baseline and error==old["points"]["0"]and
                       (result.get("ref")==old["picture"]["teams"]["n"]if old["picture"]else not result),
                       "reproduce preceding result")
                if f:
                    tasks.append((len(results),method))
                    inputs.append(f)
            results.append(sample)
    require(len(previous)==len(results),"all linked windows")
    for (idx,method),out in zip(tasks,decide(str(g["game"]),inputs),strict=True):
        if out:results[idx]["conditions"][method]["report"]={h:out[h]for h in ("press","support")}
    for sample in results:
        base=sample.pop("expected")
        require(base==sample["conditions"]["original"]["report"],"same program")
        for r in sample["conditions"].values():
            v=r.pop("report")
            r.update(pressChange=(base or {}).get("press")!=(v or {}).get("press"),
                     supportChange=(base or {}).get("support")!=(v or {}).get("support"))
    return dict(directions=vote,records=results)


def read(game,ref,rev):
    result=load(path(game))
    require(result["signature"]==signature(game,ref,rev),"same direction inputs")
    return result


def run():
    rev=version()
    pairs=match.version()
    shape=geo.version()
    coords=clock.version()
    began=time.monotonic()
    with snapshots.engine()as engine:
        for game,ref in match.pairings():
            dest=path(game)
            if not dest.exists():
                sig=signature(game,ref,rev)
                data=analyze(game,ref,pairs,shape,coords,engine)
                require(sig==signature(game,ref,rev),"stable references")
                save(dest,dict(signature=sig,**data))
            z=read(game,ref,rev)
            print(game["game"],z["directions"]["reversed"],len(z["records"]),round(time.monotonic()-began,1),flush=True)
    require(version()==rev,"unchanged code")


if __name__=="__main__":run()
