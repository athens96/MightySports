"""Link each FIFA match to exactly one StatsBomb fixture by date, opponent and competition."""
from __future__ import annotations

import argparse
from collections import Counter
from functools import lru_cache
import time

from common import CACHE, HERE, OUT, file_hash, guard, load, save
import fifa_extract as raw
import fifa_tables as tables
from fifa_extract import require, plain, EDITIONS
from snapshots import BASE

TAG="fifa-reference"
ARCHIVES={2022:"43/106",2023:"72/107"}
NATIONS={"southkorea":"korearepublic", "iran":"iriran", "unitedstates":"usa",
         "zambiaw":"zambia", "chinapr":"chinapr", "vietnam":"vietnam"}


def nation(s):
    n=plain(s.removesuffix(" Women's"))
    return NATIONS.get(n,n)


@lru_cache(None)
def fixtures(year):
    games=load(BASE/"matches"/(ARCHIVES[year]+".json"))
    result={}
    clubs=set()
    for m in games:
        require(m["season"]["season_name"]==str(year), "season")
        roles=("home_team","away_team")
        pair=tuple(nation(m[k][k+"_name"])for k in roles)
        require(len(set(pair))==2, "teams")
        clubs.update(pair)
        key=m["match_date"],tuple(sorted(pair))
        require(key not in result, "ambiguous fixture")
        result[key]=dict(teams=pair,id=str(m["match_id"]),score=[m["home_score"],m["away_score"]],
                         codes=[m[k][k+"_id"]for k in roles],
                         labels=[m[k][k+"_name"]for k in roles],
                         phase=m["competition_stage"]["name"])
    require(len(result)==64 and len(clubs)==32, "tournament")
    return result


def sb_path(key, what):
    require(what in ("lineups","events","three-sixty")and key.isdigit(), "event files")
    return BASE/what/f"{key}.json"


def link(year,slot,doc):
    match=tables.parse(doc)
    pair=[q["label"] for q in match["teams"]]
    key=(match["date"],tuple(sorted(pair)))
    row=fixtures(year).get(key)
    require(row, ("unknown opponent",key))
    teams=match["teams"]
    for k in ("in","out","ball","offer","off","lines"):
        for i,p in enumerate(q for q in doc["pages"].values() if q["kind"]==k):
            h=tables.read_name(p["cells"],435,960,31,82)
            require(h==pair[i],("team on table",p["kind"],h,pair[i]))
    key=row["id"]
    lineups=load(sb_path(key,"lineups"))
    by_team={s["team_id"]:s for s in lineups}
    require(len(lineups)==len(by_team)==2 and set(by_team)==set(row["codes"]), ("lineup teams", key))
    for team in teams:
        idx=row["teams"].index(team["label"])
        code=row["codes"][idx]
        lineup=by_team[code]
        require(team["totals"]["goals"]==row["score"][idx],("score differs",key))
        require(nation(lineup["team_name"])==team["label"], ("name differs",key))
        people=lineup["lineup"]
        shirts={p["jersey_number"]:p["player_id"]for p in people}
        require(len(shirts)==len(people)==len(set(shirts.values())), ("duplicate shirt",key))
        present={p["jersey_number"]for p in people if p["positions"]}
        known={p["shirt"]for p in team["players"]}
        require(known<=set(shirts), ("no matching shirt",key,known-set(shirts)))
        for player in team["players"]:
            player.update(id=shirts[player["shirt"]],active=player["shirt"]in present)
        team.update(code=code, listed=row["labels"][idx], home=not idx,
                    onlyOfficial=sorted(known-present),onlyStats=sorted(present-known))
    return dict(slot=slot,id=key,year=year,stage=row["phase"],**match)


def version():
    return guard(TAG,[HERE/p for p in ("fifa_reference.py","fifa_tables.py","fifa_extract.py",
                                        "FIFA_INPUT.md","snapshots.py")])


def path(year):
    return CACHE/TAG/f"{year}.json"


def history(year,rev):
    return dict(version=rev,year=year,hub=file_hash(OUT/"fifa-inputs.json"),
                matches=file_hash(BASE/"matches"/(ARCHIVES[year]+".json")),
                lineup={d["id"]:file_hash(sb_path(d["id"],"lineups"))for d in fixtures(year).values()},
                parsed=[file_hash(raw.path(year,i))for i in range(1,65)])


def confirm(records):
    require(len(records)==len({m["id"] for m in records})==64, "unique tournament")
    require([m["no"]for m in records]==list(range(1,65)), "match numbers")
    require(len({m["slot"]for m in records})==64, "summary references")
    return records


def read(year, code):
    data=load(path(year))
    require(data["signature"]==history(year,code), "different fixture version")
    return confirm(data["matches"])


def generate(years):
    code=version()
    o=raw.candidates()
    stamp=raw.rev()
    start=time.monotonic()
    for year in years:
        sig=history(year,code)
        games=confirm(sorted([link(year,i,raw.read(year,i,o,stamp))for i in range(1,65)],key=lambda m:m["no"]))
        clubs=[s for m in games for s in m["teams"]]
        players=[p for s in clubs for p in s["players"]]
        print("tournament",year,len(games),len(clubs),len(players),round(time.monotonic()-start,1))
        print("tables",sum((Counter(s["checks"])for s in clubs), Counter()))
        print("different counts",Counter(k for s in clubs for k,v in s["differences"].items()if v))
        print("rosters",sum(len(s["onlyStats"])for s in clubs),sum(len(s["onlyOfficial"])for s in clubs))
        save(path(year),dict(signature=sig,matches=games))


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--year",type=int,action="append",choices=EDITIONS)
    generate(cli.parse_args().year or EDITIONS)

