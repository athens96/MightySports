"""Observations from the other event stream. Neither FIFA marks nor estimates enter the extractor."""
from __future__ import annotations
from collections import Counter
from math import dist
import time

from common import CACHE,HERE,guard,save,load,file_hash
from graph_match import event_kinds
from snapshots import norm
import corner_tables as source
from corner_tables import fixtures,EDITIONS,require

TAG="corner-actions-bound"
FOLLOW=frozenset(("Pass","Shot","Carry","Miscontrol","Clearance","Block","Interception","Ball Recovery","Goal Keeper"))
STOP=frozenset(("Goal Kick","Free Kick","Kick Off","Throw-in","Corner","Penalty"))
RESTART=frozenset(("Half End","Half Start","Offside","Injury Stoppage","Referee Ball-Drop"))
COLUMNS=("total","originOutside","passCount","left","right","ten","short","twenty","ground","area","inside","leftArea",
    "rightArea","leftShort","rightShort","inswing","outswing","straight","otherStyle","complete","incomplete","contact",
    "own","other","missing","lost","shot","hit","earlyStop")


def version():
    return guard(TAG,[HERE/n for n in ("CORNERS.md","CORNER_LIMITS.md","corner_events.py","corner_tables.py","graph_match.py",
        "snapshots.py","fifa_reference.py","common.py")])


def path(year,key):
    return CACHE/TAG/str(year)/(key+".json")


def clock(event):
    h,m,s=event["timestamp"].split(":")
    return int(h)*3600+int(m)*60+float(s)


def location(pt,same=True):
    q=norm(pt)
    require(-.5<=q[0]<=105.5 and -.5<=q[1]<=68.5,"pitch coordinate")
    return list(q if same else (105-q[0],68-q[1]))


def delivery_type(e):
    return e.get("pass",e.get("shot",{})).get("type",{}).get("name")


def next_action(events,start):
    e=events[start]
    t=clock(e)
    for j in range(start+1,len(events)):
        q=events[j]
        kind=q["type"]["name"]
        if q["period"]!=e["period"]or clock(q)>t+5.:break
        if kind in RESTART or delivery_type(q)in STOP:return None,"restarted"
        if kind not in FOLLOW or "location"not in q or clock(q)<t:continue
        own=e["team"]["id"]==q["team"]["id"]
        return dict(own=own,point=location(q["location"],own),kind=kind,delay=round(clock(q)-t,3)),"ok"
    return None,"absent"


def in_area(point):
    return point is not None and 105-16.5<=point[0]<=105 and abs(point[1]-34)<=20.16


def offensive_shot(events,index):
    e=events[index]
    t=clock(e)
    for j in range(index,len(events)):
        q=events[j]
        if q["period"]!=e["period"]or clock(q)>t+10.:break
        if j>index and (q["type"]["name"]in RESTART or delivery_type(q)in STOP):return False
        if clock(q)>=t and q["team"]["id"]==e["team"]["id"]and q["type"]["name"]=="Shot":return True
    return False


def extract(events,i):
    e=events[i]
    p=e.get("pass")
    begin=location(e["location"])
    end=location(p["end_location"])if p else None
    distance=dist(begin,end)if end is not None else None
    high=p.get("height",{}).get("name")if p else None
    clean=None if not p else p.get("outcome",{}).get("name")
    technique=p.get("technique",{}).get("name")if p else None
    next_point,reason=next_action(events,i)
    own=None if p is None or clean=="Unknown"else clean is None
    return dict(id=e["id"],period=e["period"],side="left"if begin[1]<34 else"right",
          start=begin,point=end,distance=distance,technique=technique,own=own,
          height=high,follow=next_point,why=reason,shot=not p,soon=offensive_shot(events,i))


def counts(rows):
    hits=Counter()
    for q in rows:
        side=q["side"]
        other=q["follow"]
        d=q["distance"]
        short=d is not None and d<=15
        inside=in_area(q["point"])
        direct=inside and not short
        method=q["technique"]
        hits.update(dict(total=1,originOutside=int(not (0<=q["start"][0]<=105 and 0<=q["start"][1]<=68)),passCount=int(q["point"]is not None),
          ten=int(d is not None and d<=10),short=int(short),twenty=int(d is not None and d<=20),
          ground=int(q["height"]=="Ground Pass"),area=int(direct),inside=int(inside),
          inswing=int(method=="Inswinging"),outswing=int(method=="Outswinging"),straight=int(method=="Straight"),
          otherStyle=int(method not in ("Inswinging","Outswinging","Straight")),
          complete=int(q["own"]is True),incomplete=int(q["own"]is False),
          contact=int(other is not None),own=int(other is not None and other["own"]),
          other=int(other is not None and not other["own"]),missing=int(other is None),
          lost=int(q["own"]is None),shot=int(q["shot"]),hit=int(q["soon"]),earlyStop=int(q["why"]=="restarted")))
        hits[side]+=1
        hits[side+"Area"]+=int(direct)
        hits[side+"Short"]+=int(short)
    return {k:hits[k]for k in COLUMNS}


def metric_tags(g):
    return fixtures.sb_path(g["id"],"events")


def signature(year,g,rev):
    return dict(year=year,id=g["id"],code=rev,game=g["no"],events=file_hash(metric_tags(g)),
             schedule=file_hash(source.path(year)))


def read(year,g,rev):
    doc=load(path(year,g["id"]))
    require(doc["signature"]==signature(year,g,rev),"same corners and feed")
    return doc["clubs"]


def recorded(events,teams):
    result={code:[]for code in teams}
    require(len(result)==2 and all(a["index"]<b["index"]for a,b in zip(events,events[1:])),"event order")
    for i,e in enumerate(events):
        if e["period"]>4 or "corner"not in event_kinds(e):continue
        result[e["team"]["id"]].append(extract(events,i))
    return [dict(code=k,observations=v,counts=counts(v))for k,v in result.items()]


def run():
    rev=version()
    previous=source.version()
    started=time.monotonic()
    for year in EDITIONS:
        counters=Counter()
        for game in source.read(year,previous):
            dest=path(year,game["id"])
            if not dest.exists():
                sig=signature(year,game,rev)
                clubs=recorded(load(metric_tags(game)),[q["code"]for q in game["teams"]])
                require(signature(year,game,rev)==sig,"same inputs")
                save(dest,dict(signature=sig,clubs=clubs))
            for club in read(year,game,rev):counters.update(club["counts"])
        print(year,dict(counters),round(time.monotonic()-started,1),flush=True)
    require(rev==version(),"code changes")


if __name__=="__main__":run()
