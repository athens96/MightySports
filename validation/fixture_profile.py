"""Verify event grouping before scoring. Inspect supporting text, never run source code."""
from __future__ import annotations

from collections import Counter
import json
from itertools import groupby
from zipfile import ZipFile

import ijson

from common import OUT, load, save
from fixture_sources import SB, WY, sb_map, wy_map


def wyscout():
    seen=set()
    with ZipFile(WY/"events.zip")as z:
        for member in sorted(z.namelist()):
            if not member.startswith("events_")or not member.endswith(".json"):
                raise ValueError(member)
            with z.open(member)as stream:
                it=ijson.items(stream,"item",use_float=True)
                for key,g in groupby(it,key=lambda e:e["matchId"]):
                    if key in seen:raise ValueError(("disjoint match",member,key))
                    seen.add(key)
                    yield key,list(g)


def check_wy():
    expected={q["wyId"]:q for q in wy_map().values()}
    rows={}
    tags=Counter()
    stats=Counter()
    for key,events in wyscout():
        meta=expected[key]
        info=Counter(total=len(events))
        info["dup"]=len(events)-len({e["id"]for e in events})
        for e in events:
            if str(e["teamId"])not in meta["teamsData"]:
                info["unknown"]+=1
            info[e["matchPeriod"]]+=1
            if not 0<=e["eventSec"]<6000:info["clock"]+=1
            for tag in e["tags"]:
                i=tag["id"]
                if i in (101,102,301,1701,1702,1703,1901):
                    tags[f"{i}/{e['eventId']}/{e['subEventId']}"]+=1
        rows[str(key)]=dict(info)
        stats.update(info)
    if set(map(int,rows))!=set(expected):raise ValueError("incomplete Wyscout events")
    save(OUT/"wire-wy-status.json",dict(info=stats,rows=rows,tags=tags))
    print("Wyscout",stats,tags,flush=True)


def check_sb():
    rows={}
    stats=Counter()
    for idx,(key,fixture)in enumerate(sb_map().items(),1):
        try:
            events=load(SB/f"events/{key}.json")
            teams=load(SB/f"lineups/{key}.json")
        except (json.JSONDecodeError, UnicodeDecodeError) as err:
            print("invalid JSON",key,str(err)[:120],flush=True)
            rows[str(key)]=dict(invalid=1)
            stats["invalid"]+=1
            continue
        sides={fixture[s+"_team"][s+"_team_id"]for s in ("home","away")}
        info=Counter(total=len(events))
        if sides!={s["team_id"]for s in teams} or len(teams)!=2:info["teamError"]+=1
        for team in teams:
            persons=team["lineup"]
            if len(persons)!=len({r["player_id"]for r in persons}):info["duplicateID"]+=1
            jerseys=[r.get("jersey_number")for r in persons]
            if len(jerseys)!=len(set(jerseys)):info["jerseyClash"]+=1
            info["noNumber"]+=jerseys.count(None)
        info["dup"]=len(events)-len({e["id"]for e in events})
        info["inversions"]=sum(b["index"]<=a["index"]for a,b in zip(events,events[1:]))
        for e in events:
            if e["team"]["id"]not in sides:info["unknown"]+=1
            period=str(e["period"])
            info[period]+=1
            name=e["type"]["name"]
            if name in {"Own Goal Against","Own Goal For","Substitution","Starting XI"}:
                info[name]+=1
            if name=="Half End":info["end"+period]+=1
            if name=="Shot":
                info["shot"+period]+=1
                if e["shot"].get("type",{}).get("name")=="Penalty":info["penalty"+period]+=1
            card=e.get("bad_behaviour",{}).get("card") or e.get("foul_committed",{}).get("card")
            if card:info[card["name"]]+=1
        rows[str(key)]=dict(info)
        stats.update(info)
        if not idx%500:print("StatsBomb",idx,flush=True)
    save(OUT/"wire-sb-status.json",dict(info=stats,rows=rows))
    print("StatsBomb",stats,flush=True)


if __name__=="__main__":
    check_wy()
    check_sb()

