"""Use event order only to propose a receiver, then open the linked StatsBomb field."""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
import json
import hashlib
import time

from common import HERE, OUT, RAW, CACHE, guard, load, save
from fetch import is_valid
from fixture_sources import SB, sb_map


TAG = "hidden-receiver"
FILES = {
    "stats-more":"b90a115d3185e7b61fb716ed7ca4ff198608cb7a152a563bbd0f2ea046762ec0",
    "stats360":"528928fd51ab62b99cd699ba27feeeedf30180e9ec8af2cabae6fe2c95d7cec2",
}
TYPES = frozenset(("Carry","Pass","Shot","Dribble"))
STOP = frozenset(("50/50","Duel","Block","Interception","Clearance","Ball Recovery","Miscontrol",
                  "Goal Keeper","Dispossessed","Foul Committed","Foul Won","Offside","Injury Stoppage",
                  "Half End","Referee Ball-Drop","Substitution","Player Off","Player On"))
CLOCKS = (1500,3000,6000)
OPTIONS = ("carry","touch","fewCarry","fewTouch")
CUTS = ("all","main","cross","throw","regular","restart","counter","other",
        "short","medium","long","unsized","first","later","extra")
COLUMNS = ("count","completedKnown","failed","unnamed","proposed","equal","wrong","failedPick","unknownPick",
           "rotated","kept","lagMs","atZero","sameSender")


@dataclass(frozen=True, slots=True)
class Mark:
    at: int
    team: int
    player: int | None
    action: str


def revision():
    return guard(TAG,[HERE/p for p in ("successor.py","SUCCESSOR.md","fixture_sources.py")])


def check(condition, message):
    if not condition:
        raise ValueError("successor "+str(message))


def pins():
    data={}
    for tag,signature in FILES.items():
        scope={k:r for k,r in load(OUT/f"{tag}-inputs.json").items() if "/events/" in k}
        simple={k:r["digest"] for k,r in scope.items()}
        check(hashlib.sha256(json.dumps(simple,sort_keys=True).encode()).hexdigest()==signature,tag)
        for k,v in scope.items():
            check(k not in data,"duplicate file")
            data[k]=v
    return data


def elapsed(stamp):
    h,m,s=stamp.split(":")
    return 3600000*int(h)+60000*int(m)+round(float(s)*1000)


def observable(event):
    return Mark(elapsed(event["timestamp"]),event.get("team",{}).get("id",-1),event.get("player",{}).get("id"),
                event["type"]["name"])


def suggest(p,n):
    if (not n or n.action not in TYPES or not p.player or not n.player
            or p.team<0 or n.team!=p.team or n.player==p.player):
        return None
    delay=n.at-p.at
    if delay<0 or delay>max(CLOCKS):
        return None
    return n.player,delay,n.action=="Carry"


def candidates(rows):
    further=None
    nearest=None
    proposals=[]
    for row in reversed(rows):
        t=row.action
        if t=="Pass":
            proposals.append((suggest(row,nearest),suggest(row,further)))
        if t in TYPES:
            nearest=further=row
        elif t in STOP:
            nearest=row
    return proposals[::-1]


def targets(event):
    p=event["pass"]
    failed="outcome"in p
    target=p.get("recipient",{}).get("id")
    what=p.get("type",{}).get("name")
    group="throw" if what=="Throw-in" else "cross" if p.get("cross") else "main"
    filters=["all",group]
    if group=="main":
        phase=event.get("play_pattern",{}).get("name")
        if phase=="From Counter":
            state="counter"
        elif phase in ("From Corner","From Throw In","From Free Kick","From Goal Kick","From Kick Off"):
            state="restart"
        elif phase=="Regular Play":
            state="regular"
        else:
            state="other"
        size=p.get("length")
        filters.extend([state,"unsized" if size is None else "short" if size<10 else "medium" if size<25 else "long",
                        "first" if event["period"]==1 else "later" if event["period"]==2 else "extra"])
    return failed,target,filters


def summarize(period,grid):
    rows=[observable(e)for e in period]
    assigned=candidates(rows)
    decisions=[(e,q)for e,q in zip((e for e in period if e["type"]["name"]=="Pass"),assigned,strict=True)]
    for mode in OPTIONS:
        rich=mode in ("carry","touch")
        narrow=mode in ("carry","fewCarry")
        for limit in CLOCKS:
            by_side=defaultdict(list)
            choices=[]
            for event,pair in decisions:
                proposal=pair[0 if rich else 1]
                edge=None
                if proposal is not None and proposal[1]<=limit and (not narrow or proposal[2]):
                    side=event["team"]["id"]
                    edge=(side,len(by_side[side]),proposal[0],proposal[1])
                    by_side[side].append(proposal[0])
                choices.append(edge)
            seen=grid[mode,limit]
            for (event,_),choice in zip(decisions,choices,strict=True):
                failed,receiver,cuts=targets(event)
                flags=["count","failed" if failed else "unnamed" if receiver is None else "completedKnown"]
                delay=0
                good=not failed and receiver is not None
                if good and receiver==event.get("player",{}).get("id"):
                    flags.append("sameSender")
                if choice:
                    side,idx,actor,delay=choice
                    others=by_side[side]
                    placebo=others[(idx+1)%len(others)]
                    flags.extend(("proposed","failedPick" if failed else "unknownPick" if receiver is None
                                  else "equal" if actor==receiver else "wrong"))
                    if actor==placebo:
                        flags.append("kept")
                    if good and placebo==receiver:
                        flags.append("rotated")
                    if delay==0:
                        flags.append("atZero")
                for cut in cuts if limit==3000 else cuts[:2]:
                    acc=seen[cut]
                    for flag in flags:
                        acc[flag]+=1
                    acc["lagMs"]+=delay


def game(events):
    periods=defaultdict(list)
    for event in events:
        if 1<=event["period"]<=4:
            periods[event["period"]].append(event)
    grid={(mode,limit):defaultdict(lambda:Counter(dict.fromkeys(COLUMNS,0)))
          for mode in OPTIONS for limit in CLOCKS}
    for rows in periods.values():
        summarize(rows,grid)
    table=[]
    for (mode,limit),data in grid.items():
        for label in CUTS if limit==3000 else CUTS[:4]:
            c=data[label]
            check(c["count"]==c["completedKnown"]+c["failed"]+c["unnamed"],"reference parts")
            check(c["proposed"]==c["equal"]+c["wrong"]+c["failedPick"]+c["unknownPick"],"candidate parts")
            check(c["equal"]+c["wrong"]<=c["completedKnown"] and c["rotated"]<=min(c["completedKnown"],c["proposed"]),
                  "restrict completion")
            table.append(dict(mode=mode,ms=limit,cut=label,**c))
        for field in COLUMNS:
            check(data["all"][field]==sum(data[t][field] for t in CUTS[1:4]),"subtypes")
            if limit==3000:
                for tags in (CUTS[4:8],CUTS[8:12],CUTS[12:]):
                    check(data["main"][field]==sum(data[t][field] for t in tags),("partition",field))
    check(len({r["count"] for r in table if r["cut"]=="all"})==1,"same passes")
    return table


def run():
    records=sb_map()
    sources=pins()
    summary=load(OUT/"wire-sb-status.json")["rows"]
    check(len(records)==len(sources)==len(summary)==3961,"fixtures")
    stamp=revision()
    started=time.monotonic()
    all_games=[]
    groups=defaultdict(Counter)
    for idx,(key,meta) in enumerate(sorted(records.items()),1):
        path=SB/f"events/{key}.json"
        pin=sources[str(path.relative_to(RAW))]
        destination=CACHE/TAG/(str(key)+".json")
        if not destination.exists():
            check(is_valid(path,pin["size"],pin["digest"]),key)
            events=load(path)
            check(len(events)==summary[str(key)]["total"],key)
            result=game(events)
            save(destination,dict(stamp=stamp,input=pin["digest"],table=result))
        result=load(destination)
        check(result["stamp"]==stamp and result["input"]==pin["digest"],"cached input")
        line=dict(game=key,year=int(meta["match_date"][:4]),competition=meta["competition"]["competition_name"],
                  season=meta["season"]["season_name"])
        for record in result["table"]:
            group=record["mode"],record["ms"],record["cut"]
            groups[group].update({k:record[k]for k in COLUMNS})
            if group[1:]==(3000,"main"):
                line[group[0]]={k:record[k]for k in COLUMNS}
        all_games.append(line)
        if idx%200==0:
            print(idx,len(records),round(time.monotonic()-started,2),flush=True)
    data=[dict(mode=k[0],ms=k[1],cut=k[2],**q)for k,q in groups.items()]
    save(OUT/TAG/"report.json",dict(stamp=stamp,grid=data,games=all_games))
    for d in data:
        if d["ms"]==3000 and d["cut"]=="main":
            print(d)


def read():
    value=load(OUT/TAG/"report.json")
    check(value["stamp"]==revision() and len(value["games"])==3961,"report")
    return value


if __name__=="__main__":
    run()
