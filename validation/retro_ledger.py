"""Recompute the public scorebook one play at a time, separately from the app.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass

import retro_source as src
from retro_source import require

BATTING = ("pa","ab","hits","d","t","hr","bbh","so","runs","rbi","sb","cs")
PITCHING = ("bf","hits","d","t","hr","bbh","so","outs","runs")
APP_BAT = ("slot","ab","hits","hr","bbh","so","runs","rbi")
APP_PIT = ("bf","hits","hr","bbh","so","outs")
ROLES = ("batters","pitchers")
SPEC = {"batters":BATTING,"pitchers":PITCHING}
APP = {"batters":APP_BAT,"pitchers":APP_PIT}
SIDES = ("v","h")
BASES = (1,2,3)
ORIGINS = ("_b","1","2","3")
MARKS = ("rows","pitches","zero","noCount","inherited","dot","changed","mismatch","unusual",
         "countDiff","countSeen","finalActual","finalDiff","invalid","resumed")
AUDIT = ("startScore","outs","emptyFirst","placed","otherFirst","connected","occupancy",
         "swaps","swappedRunners","identity","duplicate","notBalanced","scoreIds",
         "responsibleIds","rbiCheck","between","runnerScores","runs","rbi","pa","runsOnOther",
         "thefts","caught","hit","errors","outsTotal","triple","multiple","events","last",
         "walkoffLob","noPlay","basesLoaded","stopped","scoring","auto","clear","noRows","special")


def n(r,field):
    return int(r[field] or "0")


def teams(g):
    return g["visteam"],g["hometeam"]


def lines(info):
    return int(info["vruns"]),int(info["hruns"])


def sides(r):
    return n(r,"vis_home"),1-n(r,"vis_home")


def bases(r,where):
    return tuple(r[f"br{i}_{where}"] or None for i in BASES)


def finishers(r, prefix="run"):
    return tuple(r[prefix+k] for k in ORIGINS if r[prefix+k])


def inning_key(r):
    return n(r,"inning"),n(r,"top_bot")


def rbi(r):
    return sum(n(r,"rbi"+k) for k in ORIGINS)


def completed(r):
    return r["pa"]=="1"


def hitter_turns(plays):
    turn=[]
    for r in plays:
        if turn and inning_key(r)!=inning_key(turn[-1]):
            yield turn
            turn=[]
        turn.append(r)
        if completed(r) or r["outs_post"]=="3":
            yield turn
            turn=[]
    if turn:
        yield turn


def box(row, role):
    if role=="batters":
        return dict(pa=n(row,"b_pa"),slot=int(row.get("b_lp") or 0) or None,ab=n(row,"b_ab"),hits=n(row,"b_h"),
                    d=n(row,"b_d"),t=n(row,"b_t"),hr=n(row,"b_hr"),bbh=n(row,"b_w")+n(row,"b_hbp"),
                    so=n(row,"b_k"),runs=n(row,"b_r"),rbi=n(row,"b_rbi"),sb=n(row,"b_sb"),cs=n(row,"b_cs"))
    require(role=="pitchers")
    return dict(bf=n(row,"p_bfp"),outs=n(row,"p_ipouts"),hits=n(row,"p_h"),d=n(row,"p_d"),
                t=n(row,"p_t"),hr=n(row,"p_hr"),bbh=n(row,"p_w")+n(row,"p_hbp"),
                so=n(row,"p_k"),runs=n(row,"p_r"))


def active(row):
    return any(row[k] for k in ("pa","runs","sb","cs"))


@dataclass
class Book:
    scores: dict
    teams: dict
    full: dict
    target: dict
    lines: dict


def innings(row):
    raw=[row["inn"+str(i)] for i in range(1,29)]
    while raw and raw[-1]=="":
        raw.pop()
    require(raw and all(x.isdigit() for x in raw),"inning values")
    return [int(v) for v in raw]


def almanac(year):
    matches=src.fixtures(year)
    books={gid:Book(g,{},{role:{} for role in ROLES},{role:{} for role in ROLES},{})
           for gid,g in matches.items()}
    for sheet,role in zip(("batting","pitching"),ROLES,strict=True):
        for r in src.rows(year,sheet):
            b=books[r["gid"]]
            team=r["team"]
            key=(team,r["id"])
            require(team in teams(b.scores) and key not in b.full[role],"duplicate player game")
            entry=box(r,role)
            b.full[role][key]=entry
            if role=="pitchers" or active(entry):
                b.target[role][key]=entry
    for r in src.rows(year,"teamstats"):
        b=books[r["gid"]]
        team=r["team"]
        require(team in teams(b.scores) and team not in b.teams)
        b.teams[team]={r0:{k:v for k,v in box(r,r0).items() if k!="slot"} for r0 in ROLES}
        b.lines[team]=innings(r)
    require(all(len(b.teams)==2 and all(b.target[role] for role in ROLES) for b in books.values()))
    return books


def tally(plays):
    players={role:defaultdict(Counter) for role in ROLES}
    bat=players["batters"]
    arm=players["pitchers"]
    for r in plays:
        key=r["batteam"],r["batter"]
        rival=r["pitteam"],r["pitcher"]
        if completed(r):
            result=Counter(hits=sum(n(r,k) for k in ("single","double","triple","hr")),d=n(r,"double"),
                           t=n(r,"triple"),bbh=n(r,"walk")+n(r,"hbp"),hr=n(r,"hr"),so=n(r,"k"))
            bat[key].update(result)
            arm[rival].update(result)
            bat[key].update(pa=1,ab=n(r,"ab"))
            arm[rival].update(bf=1)
        if n(r,"rbi"):
            bat[key].update(rbi=n(r,"rbi"))
        if n(r,"outs_post")>n(r,"outs_pre"):
            arm[rival].update(outs=n(r,"outs_post")-n(r,"outs_pre"))
        for pid in finishers(r):
            bat[r["batteam"],pid]["runs"]+=1
        for pid in finishers(r,"prun"):
            arm[r["pitteam"],pid]["runs"]+=1
        for m in ("sb","cs"):
            for base in ("2","3","h"):
                pid=r[m+base+"_id"]
                if pid:
                    bat[r["batteam"],pid][m]+=1
    return players


def comparison(ref, measured, app=False):
    """An absent player and a null statistic are never converted to zero."""
    by={}
    fields=APP if app else SPEC
    for role in ROLES:
        expected=ref.target[role]
        values=measured[role]
        counts=Counter(target=len(expected),roster=len(ref.full[role]),seen=len(values),
                       extra=len(set(values)-set(ref.full[role])),linked=len(set(expected)&set(values)))
        scores={}
        for k in fields[role]:
            comp=Counter(total=0,known=0,correct=0,absent=0,held=0,wrong=0,base=0,value=0,
                         relevant=0,confirmed=0)
            for person,row in expected.items():
                truth=row[k]
                if truth is None:
                    continue
                comp["total"]+=1
                comp["base"]+=truth
                comp["relevant"]+=int(truth!=0)
                if person not in values:
                    comp["absent"]+=1
                    continue
                q=values[person][k]
                if q is None:
                    comp["held"]+=1
                    continue
                comp["known"]+=1
                comp["value"]+=q
                comp["correct" if q==truth else "wrong"]+=1
                comp["confirmed"]+=int(q==truth!=0)
            require(comp["total"]==comp["absent"]+comp["held"]+comp["known"] and
                    comp["known"]==comp["correct"]+comp["wrong"])
            scores[k]=comp
        for person,row in expected.items():
            counts["exact"]+=int(person in values and all(row[k] is None or row[k]==values[person][k]
                                                         for k in fields[role]))
        by[role]=dict(counts=counts,stats=scores)
    return by


def team_agreement(ref,measured):
    report=Counter(correct=0,wrong=0,fields=0,memberDiff=0)
    for team in teams(ref.scores):
        for role in ROLES:
            for k in SPEC[role]:
                value=sum(row[k] for (t,_),row in measured[role].items() if t==team)
                full=sum(row[k] for (t,_),row in ref.full[role].items() if t==team)
                expected=ref.teams[team][role][k]
                report["fields"]+=1
                report["correct" if value==expected else "wrong"]+=1
                report["memberDiff"]+=int(full!=expected)
    return report


def base_change(r, out, previous, stats):
    before=bases(r,"pre")
    after=bases(r,"post")
    old={p for p in before if p}
    live=[p for p in after if p]
    abandoned=[r[f"lob_id{i}"] for i in BASES if r[f"lob_id{i}"]]
    if n(r,"outs_post")==3 or abandoned:
        if n(r,"outs_post")<3:
            stats["walkoffLob"]+=1
        live=abandoned
    runs=finishers(r)
    if previous is not None:
        post=bases(previous,"post")
        stats["connected"]+=1
        if tuple(map(bool,post))!=tuple(map(bool,before)):
            stats["occupancy"]+=1
        elif post!=before:
            stats["swaps"]+=1
            stats["swappedRunners"]+=sum(p!=q for p,q in zip(post,before,strict=True))
    else:
        if not old:
            stats["emptyFirst"]+=1
        elif before[1] and len(old)==1:
            stats["placed"]+=1
        else:
            stats["otherFirst"]+=1
    stats["duplicate"]+=int(len(old)!=sum(bool(x) for x in before) or
                            len(set(live)|set(runs))!=len(live)+len(runs))
    stats["identity"]+=int(bool((set(live)|set(runs))-(old|{r["batter"]})))
    stats["notBalanced"]+=int(len(old)+n(r,"pa")!=len(live)+len(runs)+out)
    stats["scoreIds"]+=int(len(runs)!=n(r,"runs"))
    stats["responsibleIds"]+=int(len(finishers(r,"prun"))!=n(r,"runs"))
    stats["rbiCheck"]+=int(rbi(r)!=n(r,"rbi"))
    stats["basesLoaded"]+=int(len(old)==3)


def game_ledger(g, plays, ref):
    clubs=teams(g)
    tally_by_team={t:[] for t in clubs}
    scores=[0,0]
    audit=Counter(dict.fromkeys(AUDIT,0))
    last=None
    for r in plays:
        inn, half=inning_key(r)
        side, defense=sides(r)
        require(0<=side<=1 and r["batteam"]==clubs[side] and r["pitteam"]==clubs[defense],"team")
        require(side==(1-half if g["htbf"]=="true" else half),"batting order")
        out=n(r,"outs_post")-n(r,"outs_pre")
        start=n(r,"outs_pre")
        value=n(r,"runs")
        audit["events"]+=1
        audit["startScore"]+=int(scores!=[n(r,"score_v"),n(r,"score_h")])
        active=last if last and inning_key(last)==(inn,half) else None
        if not active and last and last["outs_post"]!="3":
            audit["stopped"]+=1
        audit["outs"]+=int((0 if active is None else n(active,"outs_post"))!=start or
                           out<0 or start<0 or n(r,"outs_post")>3)
        base_change(r,out,active,audit)
        code=completed(r)
        audit["pa"]+=int(code)
        audit["between"]+=int(not code)
        audit["runnerScores"]+=int(not code and bool(value))
        audit["runsOnOther"]+=0 if code else value
        audit["scoring"]+=int(value>0)
        audit["runs"]+=value
        audit["rbi"]+=n(r,"rbi")
        audit["thefts"]+=sum(n(r,"sb"+k) for k in ("2","3","h"))
        audit["caught"]+=sum(n(r,"cs"+k) for k in ("2","3","h"))
        audit["hit"]+=sum(n(r,k) for k in ("single","double","triple","hr"))
        audit["errors"]+=sum(n(r,"e"+str(i)) for i in range(1,10))
        audit["outsTotal"]+=out
        audit["multiple"]+=int(out>=2)
        audit["triple"]+=int(out==3)
        audit["noPlay"]+=int(r["event"]=="NP")
        audit["auto"]+=int(r["iw"]=="1" and not r["_pitches"])
        audit["special"]+=int(r["xi"]=="1")
        audit["clear"]+=int(n(r,"outs_post")==3)
        audit["noRows"]+=int(not r["_pitches"] and code)
        scores[side]+=value
        line=tally_by_team[clubs[side]]
        if len(line)==inn-1:
            line.append(0)
        require(len(line)==inn,"missing inning")
        line[-1]+=value
        last=r
    audit["last"]=n(plays[-1],"inning")
    return dict(score=tuple(scores)==lines(g), innings=tally_by_team==ref.lines,
                winner=scores[0]!=scores[1] and clubs[int(scores[0]<scores[1])]==g["wteam"],
                away=scores[0],home=scores[1],plays=audit)


def values_and_flags(g,plays,ref,details):
    audit=game_ledger(g,plays,ref)
    field=tally(plays)
    cells=comparison(ref,field)
    for role,players in cells.items():
        require(all(v["known"]+v["absent"]==v["total"] for v in players["stats"].values()))
    count=team_agreement(ref,field)
    turn=list(hitter_turns(plays))
    conditions=Counter(
        appearances=len(turn),
        midPitcher=sum(len({p["pitcher"] for p in seq})>1 for seq in turn),
        midBatter=sum(len({p["batter"] for p in seq})>1 for seq in turn),
        paused=sum(not completed(seq[-1]) for seq in turn),
        combined=sum(len(seq)>1 for seq in turn),
        resume=int(bool(g["suspend"])),first=int(g["htbf"]=="true"),
        seven=int(g["innings"]=="7"),
        extra=int(audit["plays"]["last"]>int(g["innings"] or 9)),
        shootout=int(audit["plays"]["placed"]>0))
    return dict(gid=g["gid"],year=int(g["season"]),away=g["visteam"],home=g["hometeam"],
                stage=g["gametype"],expected=list(lines(g)),flags=conditions,
                sequence={k:details[k] for k in MARKS},ledger=audit,players=cells,teams=count)

