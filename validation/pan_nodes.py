"""Read only match keys, time and action metadata needed for SoccerTrack v2 alignment."""
from __future__ import annotations
from collections import Counter, defaultdict
import csv
import math
import numpy as np

from common import RAW,OUT,load
from fetch import is_valid
from panorama_media import GAMES,BAS
from panorama_bas import read_clock

HALVES=("FIRST_HALF","SECOND_HALF")
LINKS=RAW/"panlinks"
SUFFIXES=("_keypoints.json","_player_nodes.csv")
HOLD={"passSucceeded","passReceived"}
PASS="passSucceeded"


def require(ok,msg):
    if not ok:
        raise ValueError("panorama alignment: "+msg)


def paths(k):
    require(k in GAMES,"unknown game")
    return [LINKS/(k+suffix) for suffix in SUFFIXES]


def read_nodes(k):
    _,path=paths(k)
    out=[]
    with path.open(encoding="utf-8-sig",newline="")as source:
        for i,r in enumerate(csv.DictReader(source)):
            require(r["match_id"]==k and r["event_period"] in HALVES,"event identity")
            idx=HALVES.index(r["event_period"])
            ms=int(r["event_time"])-idx*2700_000
            def pair(prefix):
                x,y=r[prefix+"x"],r[prefix+"y"]
                if not x or not y:
                    return None
                pos=(float(x),float(y))
                require(all(map(math.isfinite,pos)),"invalid raw coordinates")
                return pos
            out.append(dict(index=i,half=idx+1,stamp=ms,actor=r["player_id"],team=r["team_id"],xy=pair(""),
                            target=r["relative_player_id"],goal=pair("relative_"),
                            tags=frozenset(r["filtered_event_types"].split())))
    return out


def action_table(k):
    doc=load(BAS/"bas"/k/(k+"_12_class_events.json"))
    require(str(doc["match_id"])==k and doc["fps"]==25.,"wrong action feed")
    acts=[]
    for q in doc["actions"]:
        half,ms=read_clock(q)
        acts.append(dict(half=half,stamp=ms,actor=q.get("player_id"),side=q["team"],event=q["label"]))
    return acts


def edition(k,records):
    names=[str(p.relative_to(RAW))for p in paths(k)]
    for p in names:
        if p in records:
            x=records[p]
            require(is_valid(RAW/p,x["size"],x["digest"]),"different published file "+p)
    return tuple(p in records for p in names)


def shares(nodes,actions):
    """Choose a shared integer offset by a same-player join, independent of all image data."""
    roster=defaultdict(list)
    for r in nodes:
        if r["actor"]:
            roster[r["actor"]].append(r["stamp"])
    pairs=Counter()
    for e in actions:
        for j in roster[e["actor"]]:
            lag=j-e["stamp"]
            if abs(lag)<=60_000:
                pairs[lag]+=1
    ranked=sorted(pairs,key=lambda dt:(-pairs[dt],abs(dt),dt))
    lag=ranked[0] if ranked else None
    top,alt=(pairs[t]if t is not None else 0 for t in (ranked+[None,None])[:2])
    observed=Counter((x["actor"],x["stamp"])for x in nodes if x["actor"])
    expected=Counter((e["actor"],e["stamp"]+(lag or 0))for e in actions)
    linked=sum((observed & expected).values())
    return dict(bas=len(actions),nodes=len(nodes),lag=lag,primary=top,second=alt,linked=linked,
                accepted=top>alt and top>=3*alt and linked*5>=len(actions)*3)


def sync(nodes,actions,half):
    rows=[r for r in nodes if r["half"]==half]
    named=[e for e in actions if e["half"]==half and e["event"]!="OUT" and e["actor"]]
    count=shares(rows,named)
    teams=defaultdict(set)
    sides=defaultdict(set)
    links=defaultdict(set)
    for r in rows:
        if r["actor"]and r["team"]:
            teams[r["actor"]].add(r["team"])
    for e in named:
        sides[e["actor"]].add(e["side"])
    for player in teams.keys()&sides.keys():
        for team in teams[player]:
            links[team].update(sides[player])
    unique=len(links)==2 and all(len(x)==1 for x in links.values()) and len(set.union(*links.values()))==2
    count.update(actors=len(teams),commonActors=len(teams.keys()&sides.keys()),teams=len(links),oriented=unique,
                 ok=bool(count["accepted"] and unique))
    if not count["ok"]:
        return count,[]
    orient={k:next(iter(d))for k,d in links.items()}
    held={r["stamp"]for r in rows if r["tags"]&HOLD}
    usable=[]
    for r in rows:
        if not r["xy"] or not r["actor"] or r["team"]not in orient:
            continue
        x,y=r["xy"]
        if not (0<=x<=1 and 0<=y<=1):
            continue
        side=orient[r["team"]]
        point=(105*y,68*x) if side=="left" else (105*(1.-y),68*(1.-x))
        usable.append(dict(**r,side=side,ms=r["stamp"]-count["lag"],point=point,hide=r["stamp"] in held,
                           test=bool(r["tags"]&HOLD)))
    usable.sort(key=lambda v:(v["ms"],v["index"]))
    count.update(eligible=len(usable),test=sum(q["test"] for q in usable),
                 hide=sum(q["hide"]for q in usable))
    return count,usable


def link_receivers(rows):
    """Coordinates must coincide exactly at published precision besides time, team and player."""
    index=defaultdict(list)
    for q in rows:
        if "passReceived" in q["tags"]and q["actor"]and q["xy"]:
            index[q["half"],q["team"],q["actor"],q["xy"]].append(q)
    matches=[]
    counts=dict.fromkeys(("reference","noReceiver","missing","ambiguous","reused","paired"),0)
    for row in rows:
        if PASS not in row["tags"]:
            continue
        counts["reference"]+=1
        if (not row["team"]or not row["actor"]or not row["target"] or not row["goal"] or
                row["actor"]==row["target"]):
            counts["noReceiver"]+=1
            continue
        candidates=[q for q in index[row["half"],row["team"],row["target"],row["goal"]]
                    if 0<q["stamp"]-row["stamp"]<=10_000]
        if len(candidates)==1:
            matches.append((row,candidates[0]))
        else:
            counts["ambiguous" if candidates else "missing"]+=1
    claims=Counter(q["index"]for _,q in matches)
    clean=[(a,b)for a,b in matches if claims[b["index"]]==1]
    counts["reused"]=len(matches)-len(clean)
    counts["paired"]=len(clean)
    require(sum(counts.values())==2*counts["reference"],"receiver partition")
    return counts,clean

