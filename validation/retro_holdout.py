"""Preserve the two-season scoring rules and test them on eight other seasons.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

import argparse
from collections import Counter
import csv
from itertools import groupby
import io
import time
import zipfile

from common import HERE, OUT, RAW, file_hash, guard, load, save
import retro_source as src
import retro_ledger as ledger
import retro_game as game
import retro_credit as credit
from retro_source import require

TAG="retro-extra"
YEARS=(2016,2018,2019,2020,2022,2023,2024,2025)


def archive(year):
    require(year in YEARS and year not in src.YEARS)
    name=f"retroextra/{year}.zip"
    entry=load(OUT/"retroextra-inputs.json")[name]
    path=RAW/name
    require(path.stat().st_size==entry["size"] and file_hash(path)==entry["digest"],
            "unexpected year edition")
    return path


def source(year,path):
    require(credit.identity()==load(credit.RESULT)["impl"],"different discovery protocol")
    return dict(season=year, digest=file_hash(path), study=file_hash(credit.RESULT),
                version=guard(TAG,[HERE/"retro_holdout.py",HERE/"RETRO_GENERAL.md"]))


def rows(year,z,sheet):
    name=f"{year}{sheet}.csv"
    require(sheet in src.SHEETS and z.namelist().count(name)==1 and z.getinfo(name).file_size<400_000_000)
    with z.open(name) as f:
        for row in csv.DictReader(io.TextIOWrapper(f,encoding="latin1",newline="")):
            require(None not in row and row.get("stattype","value")=="value","unexpected data format")
            yield row


def references(year,z):
    books={}
    for info in rows(year,z,"gameinfo"):
        gid=info["gid"]
        require(info["season"]==str(year) and gid not in books,"duplicate game")
        books[gid]=ledger.Book(info,{},{k:{} for k in ledger.ROLES},{k:{} for k in ledger.ROLES},{})
    for kind,role in zip(("batting","pitching"), ledger.ROLES, strict=True):
        for row in rows(year,z,kind):
            key=(row["team"],row["id"])
            ref=books[row["gid"]]
            require(key[0] in ledger.teams(ref.scores) and key not in ref.full[role],"duplicate line")
            val=ledger.box(row,role)
            ref.full[role][key]=val
            if role=="pitchers" or ledger.active(val):
                ref.target[role][key]=val
    for row in rows(year,z,"teamstats"):
        ref=books[row["gid"]]
        team=row["team"]
        require(team in ledger.teams(ref.scores) and team not in ref.teams)
        ref.lines[team]=ledger.innings(row)
        ref.teams[team]={role:{k:p for k,p in ledger.box(row,role).items() if k!="slot"}
                         for role in ledger.ROLES}
    require(books and all(len(ref.teams)==2 and all(ref.target.values()) for ref in books.values()))
    return books


def player_sums(data):
    flat={}
    for role in ledger.ROLES:
        tag="b" if role=="batters" else "p"
        table=data[role]
        for key in ("target","linked","exact"):
            flat[tag+"_"+key]=table["counts"][key]
        for k in ("absent","wrong","held","known","total"):
            flat[tag+"_"+k]=sum(c[k] for c in table["stats"].values())
    return flat


def check(ref,plays,parse):
    meta=ref.scores
    year=int(meta["season"])
    gid=meta["gid"]
    plays.sort(key=lambda r:int(r["pn"]))
    info=dict(gid=gid,year=year,phase=meta["gametype"],rows=len(plays),score=0,winner=0,
              line=0,accepted=0,state="input",seven=int(meta["innings"]=="7"),
              first=int(meta["htbf"]=="true"),staged=int(bool(meta["suspend"])))
    dates=list(dict.fromkeys(r["date"] for r in plays))
    if [meta["date"]]+([meta["suspend"]] if meta["suspend"] else [])!=dates:
        info["state"]="calendar"
        return info
    try:
        raw=src.sequence(plays)
    except (ValueError,KeyError):
        info["state"]="symbols"
        return info
    ledger_entry=ledger.values_and_flags(meta,plays,ref,raw)
    own=ledger_entry["ledger"]
    flags=ledger_entry["flags"]
    info.update(score=int(own["score"]),winner=int(own["winner"]),line=int(own["innings"]),
                teamChecks=ledger_entry["teams"]["fields"],teamWrong=ledger_entry["teams"]["wrong"],
                pitches=raw["pitches"],changed=raw["unusual"],extra=flags["extra"],runs=own["plays"]["runs"],
                pa=own["plays"]["pa"],turns=flags["appearances"],occupancy=own["plays"]["occupancy"],
                balance=own["plays"]["notBalanced"],official=player_sums(ledger_entry["players"]))
    by={kind:game.evaluate(meta,plays,ref,parse,kind) for kind in game.MODES}
    for key,result in by.items():
        ok=result["status"]=="ok"
        info[key]=result["status"]
        info[key+"Pass"]=int(ok)
        if ok:
            info[key+"Score"]=int(result["score"])
            info[key+"Line"]=int(result["innings"])
            info[key+"Winner"]=int(result["winner"])
            info[key+"Pitches"]=int(result["pitches"]==raw["pitches"]==result["card"]["pitches"])
            info[key+"Players"]=player_sums(result["players"])
    if not all(r["status"]=="ok" for r in by.values()):
        info["state"]=next(r["status"] for r in by.values() if r["status"]!="ok")
    else:
        outcomes,changes=credit.entry(year,plays,by)
        info.update(accepted=1,state="ok",results=outcomes,
                    differences=len(changes),remaining=sum(q["new"]=="wrong" for q in changes),
                    newErrors=sum(q["old"]!="wrong" and q["new"]=="wrong" for q in changes),
                    fixed=sum(q["old"]=="wrong" and q["new"]=="same" for q in changes))
        require(outcomes["partial"]["groups"]==outcomes["turn"]["groups"])
    return info


def perform(year,parse):
    path=archive(year)
    tag=source(year,path)
    dst=OUT/TAG/(str(year)+".json")
    if dst.exists():
        require(load(dst)["source"]==tag,"old season")
        print("reused",year,flush=True)
        return
    counts=Counter()
    items=[]
    start=time.monotonic()
    with zipfile.ZipFile(path) as z:
        books=references(year,z)
        for gid,group in groupby(rows(year,z,"plays"),key=lambda r:r["gid"]):
            require(gid in books,"duplicate play groups")
            meta=books.pop(gid)
            entry=check(meta,list(group),parse)
            items.append(entry)
            counts[entry["state"]]+=1
            if len(items)%600==0:
                print(year,len(items),round(time.monotonic()-start,1),flush=True)
        for gid,b in books.items():
            items.append(dict(gid=gid,year=year,phase=b.scores["gametype"],rows=0,score=0,winner=0,
                              line=0,accepted=0,state="noPlays"))
            counts["noPlays"]+=1
    require(sum(counts.values())==len(items)==len({q["gid"] for q in items}))
    save(dst,dict(source=tag,items=items))
    print(year,len(items),dict(counts),flush=True)


def read(year):
    data=load(OUT/TAG/(str(year)+".json"))
    require(data["source"]==source(year,archive(year)) and all(q["year"]==year for q in data["items"]))
    return data["items"]


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--year",type=int,choices=YEARS)
    options=parser.parse_args()
    with game.reader()as pipe:
        for season in YEARS if options.year is None else (options.year,):
            perform(season,pipe)
