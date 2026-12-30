"""Check match-level roster compatibility, proximity and team orientation independently."""
from collections import Counter
from math import dist
from zipfile import ZipFile
import time

import numpy as np

from common import HERE,OUT,guard,file_hash,load,save
from samba_source import SOURCE,PIN,require
import facing
from facing import match,geo,clock
from graph_checks import internal
import snapshots

TAG="response-rosters"
DIRECTIONS=("base","x","y","rotate","first")
CONDITIONS=("same","swap")


def version():
    return guard(TAG,[HERE/n for n in ("FACING_EXTRA.md","shirt_sides.py","facing.py","graph_clock.py",
             "graph_tables.py","graph_geometry.py","graph_match.py","graph_checks.py","snapshots.py","common.py")])


def path(g):
    return OUT/TAG/f"{g['game']}.json"


def book(ref):
    return match.tournament.sb_path(ref["id"],"lineups")


def signature(g,ref,rev):
    return dict(game=g["game"],ref=ref["id"],source=PIN,code=rev,lineups=file_hash(book(ref)),
        event=file_hash(match.source_paths(ref)),views=file_hash(geo.photo(ref)),passed=file_hash(facing.path(g)))


def information(rosters,ref):
    teams=sorted(rosters,key=lambda q:ref["codes"].index(q["team_id"]))
    info=[]
    for team in teams:
        marked={q["player_id"]:int(q["jersey_number"])for q in team["lineup"]if q.get("positions")}
        numbers=set(marked.values())
        goal={q["jersey_number"]for q in team["lineup"]if any(u["position"]=="Goalkeeper"for u in q.get("positions",[]))}
        require(len(numbers)==len(marked)and goal<=numbers and min(numbers)>0,"numbers on match sheet")
        info.append((marked,numbers,goal))
    return info


def single(members):
    return members[0]if len(members)==1 else None


def places(team,signs,side,rosters,actor,swap):
    # All correspondence is temporary. No identifiers need to leave the game.
    active=[i for i in range(22)if np.isfinite(signs[i])and signs[i]>0]
    own=[i for i in active if (i//11)^swap==side]
    correct=[i for i in active if signs[i]in rosters[(i//11)^swap][1]]
    either=[i for i in correct if signs[i]in rosters[1-((i//11)^swap)][1]]
    name=rosters[side][0].get(actor)
    person=single([i for i in own if signs[i]==name])
    keeper=[single([i for i in active if (i//11)^swap==s and signs[i]in rosters[s][2]])for s in (side,1-side)]
    c=dict(numbers=len(active),listed=len(correct),bothLists=len(either),onSheet=int(name is not None),
           shirt=int(person is not None),listedLocation=int(person is not None and geo.usable(team[person])),
           keepers=0,ownNear=0,otherNear=0,clearest=0,closestTeam=0,closestNumber=0,ballAndActor=0)
    if not np.isfinite(team[-1]).all():return person,c
    distances=np.linalg.norm(team[:-1]-team[-1],axis=-1)
    if all(i is not None and np.isfinite(distances[i])for i in keeper):
        a,b=distances[keeper]
        c.update(keepers=1,ownNear=int(a<b),otherNear=int(a>b))
    valid=np.flatnonzero(np.isfinite(distances))
    order=valid[np.argsort(distances[valid])]
    if len(order)>1 and distances[order[0]]<distances[order[1]]:
        j=int(order[0])
        c.update(clearest=1,closestTeam=int((j//11)^swap==side),
                closestNumber=int(j==person),ballAndActor=int(person is not None and np.isfinite(distances[person])))
    return person,c


def orient(points,name,first):
    require(name in DIRECTIONS,"orientation arm")
    turned=name=="rotate"or (name=="first"and first)
    q=points.copy()
    if name=="x"or turned:q[:,0]=105.-q[:,0]
    if name=="y"or turned:q[:,1]=68.-q[:,1]
    return q


def distances(positions,view,event,actor,side):
    aim=snapshots.norm(event["location"])
    present=actor is not None and geo.usable(positions[actor])
    point=dist(aim,positions[actor])if present else None
    cloud=facing.photo(view,positions,side)
    return dict(person=point,people=cloud.get("ref",0),
        ball=dist(aim,positions[-1])if np.isfinite(positions[-1]).all()else None)


def settings(data,actors,view,event,team,flip,first):
    positions=geo.orient(data[:,:2],flip)
    result={}
    for swap,code in enumerate(CONDITIONS):
        player,choices=places(positions,data[:,4],team,actors,event.get("player",{}).get("id"),swap)
        poses={k:distances(orient(positions,k,first),view,event,player,team^swap)for k in DIRECTIONS}
        result[code]=dict(checks=choices,positions=poses)
    return result


def evaluate(archive,g,ref,clocks,series):
    actors=information(load(book(ref)),ref)
    prior=facing.read(g,ref,series)["records"]
    _,links=match.read(g,ref,clocks)
    lookup,views=internal(ref)
    labels={a["id"]:a for a in g["candidates"]if a["frames"]}
    rows=[]
    for k in match.KINDS:
        for left,right,_,side,_ in links[k]:
            if left not in labels:continue
            first=prior[len(rows)]
            row=labels[left]
            entry=lookup[right]
            view=views.get(right)
            require(first["kind"]==k and first["period"]==row["period"],"same record")
            t,x=clock.read_view(archive,g["game"],row,"full")
            stamp=np.rint(t*clock.US).astype("i8")
            p=clock.nearest(stamp,row["time"])
            q=settings(x[p],actors,view,entry,side,row["flip"],first["conditions"]["first"]["turn"])
            n=len(view["freeze_frame"])if view else 0
            for new,old in (("base","original"),("first","first")):
                a=q["same"]["positions"][new]
                b=first["conditions"][old]
                require(a["people"]==b["pairs"].get("ref",0)and a["ball"]==b["distance"],"same placement")
            rows.append(dict(period=row["period"],kind=k,n=n,**q))
    require(len(prior)==len(rows),"same number of records")
    return dict(extra=any(r["period"]>=3 for r in labels.values()),records=rows)


def read(g,ref,rev):
    data=load(path(g))
    require(data["signature"]==signature(g,ref,rev),"roster signatures")
    return data


def run():
    rev=version()
    clocks=match.version()
    series=facing.version()
    require(file_hash(SOURCE)==PIN,"known archive")
    now=time.monotonic()
    with ZipFile(SOURCE)as src:
        for g,ref in match.pairings():
            dest=path(g)
            if not dest.exists():
                sig=signature(g,ref,rev)
                d=evaluate(src,g,ref,clocks,series)
                require(sig==signature(g,ref,rev),"sources unchanged")
                save(dest,dict(signature=sig,**d))
            trial=read(g,ref,rev)
            print(g["game"],len(trial["records"]),int(trial["extra"]),round(time.monotonic()-now,2),flush=True)
    require(rev==version(),"same code")


if __name__=="__main__":run()
