"""Final join. Count all disagreements and preserve what was in each publication."""
from __future__ import annotations

from collections import Counter

from common import OUT, load
import fifa_models as models
import fifa_reference as reference
import fifa_events as replay
from fifa_extract import require,name,EDITIONS


TEAM_COLUMNS=("goals","shots","passes","complete","lines","crosses","carries","direct","pressures")


def dedup(year):
    all_games={y:reference.fixtures(y) for y in EDITIONS}
    records={}
    for y in EDITIONS:
        rows=all_games[y].values()
        participants={p["id"] for m in rows for t in load(replay.path(m["id"]))["teams"]for p in t["people"]}
        records[y]=dict(codes={i for m in rows for i in m["codes"]},
                        nations={q for m in rows for q in m["teams"]}, persons=participants,
                        ids={m["id"]for m in rows})
    overlap={k:records[2022][k]&records[2023][k]for k in records[year]}
    require(not any(overlap[k]for k in ("codes","persons","ids")), "same athlete or club in both")
    return dict(registered=len(records[year]["persons"]),clubs=len(records[year]["codes"]),
                countries=sorted(overlap["nations"]))


def notes(game,side,observation):
    """Inspect the underlying sheet only for discrepancies, never for training."""
    detail=[]
    if side["onlyOfficial"] or side["onlyStats"]:
        players={q["shirt"]:q["id"]for q in observation["people"]}
        group=next(r["lineup"]for r in load(reference.sb_path(game["id"],"lineups"))
                   if r["team_id"]==side["code"])
        people={v["jersey_number"]:v for v in group}
        events=load(reference.sb_path(game["id"],"events"))
        for kind in ("onlyOfficial","onlyStats"):
            for no in side[kind]:
                actor=players[no]
                appear=[q for q in events if q.get("player",{}).get("id")==actor]
                arrived=[q for q in events if q.get("substitution",{}).get("replacement",{}).get("id")==actor]
                start=people[no]["positions"][0]["from"] if people[no]["positions"] else None
                penalties=sum(q["period"]==5 and q["type"]["name"]=="Shot"for q in appear)
                yellow=sum(q.get("bad_behaviour",{}).get("card",{}).get("name")=="Yellow Card"for q in appear)
                detail.append(dict(side=kind,shirt=no,start=start,events=len(appear),
                                   yellow=yellow,cameOn=len(arrived),shootout=penalties))
    return detail


def squad(official,eye,output):
    by_id={p["id"]:p for p in eye["people"]}
    assessed={p["id"]:p for p in output["players"]}
    require(len(by_id)==len(eye["people"])==len(output["players"])and set(by_id)==set(assessed),"player set")
    row=[]
    for p in official["players"]:
        case=assessed[p["id"]]
        record=by_id[p["id"]]
        require(case["shirt"]==p["shirt"]==record["shirt"],"shirt number alignment")
        if p["active"]:
            row.append((p,record,case))
    require(len(row)+len(official["onlyOfficial"])==len(official["players"]), "shirt coverage")
    return row


def check_team(m,official,observation,pair):
    t=official["totals"]
    residual=official["differences"]
    o=observation["counts"]
    require(set(residual)==set(TEAM_COLUMNS) and
            not any(v for k,v in residual.items()if k!="goals"),"different row totals")
    require(not any(v for k,v in official["checks"].items()if k!="absentOffer"),"individual table differences")
    require(t["goals"]==o.get("ownFor",0)+o["totalgoals"], "score after own goals")
    scoring=[dict(shirt=r["shirt"],official=r["goals"],observed=s["goals"]) for r,s,_ in pair
             if r["goals"]!=s["goals"]]
    return dict(team=official["label"], listed=official["listed"], roster=notes(m,official,observation),
                entered=len(official["players"]),shared=len(pair),
                offers=[p["shirt"]for p in official["players"]if "offers"not in p],
                officialOwn=-residual["goals"],own=o.get("ownFor",0),scoring=scoring,
                score=t["goals"])


def join(year):
    games=reference.read(year,reference.version())
    docs=models.read(year,models.version())
    submitted={(p["id"],p["code"]):p for p in docs}
    require(len(submitted)==128, "two predictions per game")
    manifest=load(OUT/"fifa-inputs.json")
    checked=dedup(year)
    teams=[]
    clips=[]
    participants=set()
    partnered=set()
    data_totals=Counter()
    sample_totals=Counter()
    code=replay.version()
    for m in games:
        key=m["id"]
        raw=replay.read(key,code)
        data={d["code"]:d for d in raw["teams"]}
        sample_totals.update(raw["sample"])
        url=manifest[name(year,m["slot"])]["url"]
        segment=dict(year=year,id=key,game=m["no"],stage=m["stage"],date=m["date"],url=url,
                     sample=raw["sample"],teams=[])
        for i,t in enumerate(m["teams"]):
            opposite=m["teams"][1-i]
            other=opposite["code"]
            tag=t["code"]
            observed=data[tag]
            estimate=submitted.pop((key,tag))
            individual=squad(t,observed,estimate)
            quality=check_team(m,t,observed,individual)
            participants.update(p["id"]for p in t["players"])
            partnered.update(p["id"]for p,_,_ in individual)
            data_totals.update(entered=len(t["players"]), assessed=len(individual),
                               onlyOfficial=len(t["onlyOfficial"]),onlyStats=len(t["onlyStats"]),
                               absentOffer=len(quality["offers"]),officialOwn=quality["officialOwn"],
                               statsOwn=quality["own"],scoring=len(quality["scoring"]))
            row=dict(year=year, game=m["no"], id=key, country=t["label"], code=tag,
                     overlap=t["label"]in checked["countries"], report=t, predicted=estimate,
                     observed=observed, players=individual, opponent=opposite, counter=data[other],
                     match=quality)
            teams.append(row)
            segment["teams"].append(quality)
        clips.append(segment)
    require(not submitted and len(clips)==64 and len(teams)==128, "team accounting")
    checks=dict(games=len(games),teams=len(teams),participants=len(participants),paired=len(partnered),
                totals=len(teams)*(len(TEAM_COLUMNS)-1),counts=data_totals,samples=sample_totals,**checked)
    require(checks["counts"]["entered"]==checks["counts"]["assessed"]+checks["counts"]["onlyOfficial"],
            "person coverage")
    return teams,clips,checks

