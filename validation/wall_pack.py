"""Distinguish live displays from fresh detections, and observed from supplied inputs."""
from __future__ import annotations
from collections import Counter
from itertools import product

from graph_numbers import merge
import wall
from wall import STATES,GROUPS,ARMS,LAST,require
import wall_status as dfl
from wall_status import stream

TAGS=((wall.TAG,64),(stream.TAG,7))
TALLIES=("ticks","fresh","shown","three","four","nearN","near","withinN","within","shiftedN","shifted")
FIELDS=("n","available","fresh","shown","members")


def summarize(label,rows,arm,when):
    col=ARMS.index(arm)
    now=LAST.index(when)
    flags=Counter()
    cases=Counter()
    n=0
    for game,row in rows:
        if row["group"]!=label:continue
        n+=1
        why,members,elapsed=row["predictions"][now][col]
        baseline=row["predictions"][now][0][1]
        seen=int(members>0)
        flags.update({why:1})
        flags.update(shown=seen,members=members,lag=elapsed or 0,inherited=int(seen and why!="yes"),
                     gain=int(seen and not baseline),loss=int(not seen and bool(baseline)))
        cases[game]+=seen
        for source in ("views","shot"):
            obs=row[source]
            name=source+("Unknown"if obs is None else"Many"if obs["row"]>=3 else"Few")
            flags[name]+=1
            flags[name+"Shown"]+=seen
    keys=list(STATES)+["shown","inherited","members","gain","loss","lag"]
    for source in ("views","shot"):
        groups=[source+x for x in ("Many","Few","Unknown")]
        for tail in ("","Shown"):
            keys.extend(g+tail for g in groups)
            require(sum(flags[g+tail]for g in groups)==(n if not tail else flags["shown"]),"independent coverage")
    require(n==sum(flags[k]for k in STATES)and flags["yes"]+flags["inherited"]==flags["shown"]and
        flags["gain"]<=flags["shown"]and 0<=flags["lag"]<=flags["inherited"]*1150,"display partition")
    return dict(kind=label,mode=arm,offset=when,n=n,games=len(cases),displayGames=sum(a>0 for a in cases.values()),
                **{k:flags[k]for k in keys})


def international():
    rev=wall.version()
    data=[(g["game"],item)for g,reference in wall.match.pairings()for item in wall.read(g,reference,rev)]
    require(len(set(g for g,_ in data))==64,"all regular halves")
    require(Counter(q["group"]for _,q in data)==dict(direct=45,restart=1474,corner=529,open=448),"all four controls")
    rows=[summarize(label,data,arm,when)for label,arm,when in product(GROUPS,ARMS,LAST)]
    for item in rows:
        first=next(a for a in rows if a["kind"]==item["kind"]and a["offset"]==item["offset"]and a["mode"]=="strict")
        require(item["shown"]==first["shown"]+item["gain"]-item["loss"],"pair by event")
    return rows


def aggregate(rows,mode,status):
    q=[r for r in rows if r["mode"]==mode and r["status"]==status]
    data=merge(q,TALLIES)
    for key in ("stretches","seconds1","seconds5"):
        data[key]=sum(e[key]for e in q)if status=="all"else None
    data["longest"]=max(e["longest"]for e in q)if status=="all"else None
    require(0<=data["fresh"]<=data["shown"]==data["three"]+data["four"]<=data["ticks"]and
        0<=data["near"]<=data["within"]<=data["shown"]and
        0<=data["shifted"]<=data["shown"]and data["nearN"]<=data["withinN"]<=data["ticks"],"tick partition")
    return dict(mode=mode,status=status,**data)


def summarize_events(events):
    result={}
    for row in events:
        key=tuple(row[z]for z in ("clock","mode","offset","kind"))
        acc=result.setdefault(key,Counter())
        acc.update({k:row[k]for k in FIELDS})
    total=[]
    for (clock,mode,offset,kind),count in sorted(result.items()):
        require(0<=count["fresh"]<=count["shown"]<=count["available"]<=count["n"],"DFL displayed events")
        total.append(dict(clock=clock,mode=mode,offset=offset,kind=kind,**count))
    require(len(total)==11*3*5 and sum(e["n"] for e in total if e["clock"]=="feed"and e["mode"]=="strict"and not e["offset"])==823,"all events on primary clock")
    return total


def collect():
    worlds=international()
    checks,parts,events=dfl.evaluate()
    require(checks["ticks"]==401061 and checks["events"]==823 and checks["both"]==159,"DFL coverage")
    history=[aggregate(parts,m,s)for m,s in product(stream.MODES,dfl.SPLITS)]
    for m in stream.MODES:
        sections=[q for q in history if q["mode"]==m]
        require(all(sections[0][k]==sum(e[k]for e in sections[1:])for k in TALLIES),"all clock states")
        require(sections[0]["ticks"]==checks["ticks"],"same 10Hz feed")
    by_game=[dict(game=key,**aggregate([e for e in parts if e["game"]==key],m,"all"))
                  for key,m in product(stream.games(),stream.MODES)]
    return dict(windows=worlds,checks=checks,spans=history,league=summarize_events(events),games=by_game)


def csv_files(data):
    return {"wall-cup.csv":data["windows"],"wall-moments.csv":data["league"],"wall-clock.csv":data["spans"],
            "wall-games.csv":data["games"],"wall-checks.csv":[data["checks"]]}


if __name__=="__main__":
    print({k:len(v)for k,v in csv_files(collect()).items()})

