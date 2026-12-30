"""Check consistency of event actor positions and directions across competitions."""
from __future__ import annotations
from collections import Counter,defaultdict
from math import dist
import time

from common import RAW,HERE,OUT,save,load,guard
from fetch import is_valid
from graph_checks import rotate
from snapshots import inventory,BASE,norm
from samba_source import require
from moment_archive import BAD,MISSING

TAG="snapshot-directions"
YEAR_A="FIFA World Cup 2022"
YEAR_B="Women's World Cup 2023"
RADII=(1,2,5)
SPECIAL="Foul Won"
FOUL="Foul Committed"


def version():
    return guard(TAG,[HERE/f for f in ("AXES.md","axis_checks.py","graph_checks.py","moment_archive.py","snapshots.py","fetch.py")])


def roles(event):
    possession=event.get("possession_team",{}).get("id")
    if possession is None:return "unknown"
    return "own"if event["team"]["id"]==possession else "other"


def pile(view,turn=False,labels=False,invert=False):
    pts=[]
    for r in view["freeze_frame"]:
        x,y=norm(r["location"])
        if turn:x,y=rotate((x,y))
        pts.append((round(x,3),round(y,3),labels and bool(r["teammate"])!=invert))
    return Counter(pts)


def paired(q,people,index,views):
    refs=[index[k]for k in q.get("related_events",[]) if k in index and index[k]["type"]["name"]==FOUL
              and index[k]["team"]["id"]!=q["team"]["id"]]
    result=dict(related=int(len(refs)==1),two=0,unchanged=0,turned=0,opposite=0,unchangedLabels=0,
                changedActor=0,actors=0)
    if len(refs)!=1 or refs[0]["id"] not in views:return result
    other=views[refs[0]["id"]]
    first=pile(people)
    a,b=([norm(r["location"])for r in p["freeze_frame"]if r["actor"]]for p in (people,other))
    result.update(two=1,unchanged=int(first==pile(other)),turned=int(first==pile(other,True)),
                  opposite=int(pile(people,labels=True)==pile(other,labels=True,invert=True)),
                  unchangedLabels=int(pile(people,labels=True)==pile(other,labels=True)),
                  actors=int(len(a)==len(b)==1),changedActor=int(len(a)==len(b)==1 and dist(a[0],b[0])>.001))
    return result


def init():
    return Counter(events=0,location=0,views=0,eligible=0,actor=0,rival=0,absent=0,ambiguous=0,
           **{k+str(n):0 for k in ("raw","turn","both")for n in RADII})


def evaluate(events,photos):
    by={q["id"]:q for q in events}
    views={q["event_uuid"]:q for q in photos}
    require(len(events)==len(by)and len(photos)==len(views),"unique records")
    result=defaultdict(init)
    side=Counter()
    for q in events:
        if q["period"]>4:continue
        name=q["type"]["name"]
        team=roles(q)
        v=views.get(q["id"])
        c=result[(name,team)]
        c["events"]+=1
        c["views"]+=int(v is not None)
        c["location"]+=int("location"in q)
        if v is None or "location"not in q:continue
        if name==SPECIAL:side.update(paired(q,v,by,views))
        c["eligible"]+=1
        a=[r for r in v["freeze_frame"]if r["actor"]]
        if len(a)!=1:
            c["absent"if not a else"ambiguous"]+=1
            continue
        c["actor"]+=1
        c["rival"]+=int(not a[0]["teammate"])
        position=norm(a[0]["location"])
        target=norm(q["location"])
        da=dist(position,target)
        db=dist(rotate(position),target)
        for n in RADII:
            c["raw"+str(n)]+=int(da<=n)
            c["turn"+str(n)]+=int(db<=n)
            c["both"+str(n)]+=int(max(da,db)<=n)
    keys=set(by)&set(views)
    return dict(pairs=side,groups=[dict(kind=k,team=t,**v)for (k,t),v in sorted(result.items())],
                linked=len(keys),unmatched=len(photos)-len(keys),total=len(events),views=len(photos))


def path(key):
    return OUT/TAG/f"{key}.json"


def inputs(key,code,registry,group):
    parts=(BASE/"events"/(key+".json"),BASE/"three-sixty"/(key+".json"))
    bits={k:registry[str(p.relative_to(RAW))]["digest"]for k,p in zip(("events","frames"),parts,strict=True)}
    return dict(key=key,group=group,code=code,**bits),parts


def read(key,code,registry,group):
    q=load(path(key))
    sig,_=inputs(key,code,registry,group)
    require(q["signature"]==sig and (q["linked"]==0)==(key in MISSING),"same record coverage")
    return q


def run():
    registry=load(OUT/"stats360-inputs.json")
    rev=version()
    now=time.monotonic()
    for i,(key,group)in enumerate(inventory().items(),1):
        if key==BAD:continue
        if not path(key).exists():
            sig,(a,b)=inputs(key,rev,registry,group)
            require(all(is_valid(p,d["size"],d["digest"])for p in (a,b)for d in [registry[str(p.relative_to(RAW))]]),"original edition")
            result=evaluate(load(a),load(b))
            save(path(key),dict(signature=sig,**result))
        score=read(key,rev,registry,group)
        if i%20==0 or i==426:print(i,key,score["linked"],round(time.monotonic()-now,1),flush=True)
    require(rev==version(),"code changed")


if __name__=="__main__":run()
