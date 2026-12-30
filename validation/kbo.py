"""Cross-check the production KBO importer and the actual JS archive parser.

Prediction and independent results lookup are separate. Do not infer any record
from a postponed game. The external archive is not the official commission.
"""
from __future__ import annotations
import collections
import itertools
import json
import re
import subprocess
import sys

import duckdb

from common import BASEBALL,CACHE,HERE,RAW,OUT,file_hash,guard,load,save
sys.path.insert(0,str(BASEBALL.parent/"scripts"))
import kbo_convert as kbo
import kbo_games as config

TEAMS={"HT":"KIA","SS":"SAM","SK":"SSG","KT":"KT","LG":"LG","HH":"HAN","OB":"DOO","WO":"KIW","NC":"NC","LT":"LOT"}
TAG="kbo"
YEARS=(2023,2024,2025,2026)


def read_rows(db):
    # Match the production season-wide name map even when a runner never bats.
    cols=[c for c in kbo.COLUMNS if c in db.sql("from pitches limit 0").columns]
    kbo.check_columns(cols)
    def rows():
        cur=db.execute("select "+",".join(cols)+" from pitches order by game_pk,at_bat_number,pitch_number")
        while chunk:=cur.fetchmany(2048):
            for row in chunk:
                yield kbo.clean(dict(zip(cols,row,strict=True)))
    names={}
    for b,bs,p,ps in db.sql("select batter,batter_name,pitcher,pitcher_name from pitches").fetchall():
        names[b]=bs
        names[p]=ps
    for key,group in itertools.groupby(rows(),key=lambda q:q["game_pk"]):
        yield key,names,list(group)


def predict(year,revision):
    dest=CACHE/TAG/f"{year}.json"
    data=RAW/"kbo/v0"/f"kbo_pbp_{year}.parquet"
    if file_hash(data)!=config.SEASONS[year]:
        raise ValueError("KBO release not the pinned product data")
    if dest.exists():
        if load(dest)["revision"]!=revision:
            raise ValueError("changed converter")
        return
    db=duckdb.connect(config={"threads":1})
    db.from_parquet(str(data)).create_view("pitches")
    accepted=[]
    excluded=[]
    with subprocess.Popen(["node",str(HERE/"kbo_reader.mjs"),str(BASEBALL/"public/analysis.mjs")],
                stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf8")as node:
        for key,names,rows in read_rows(db):
            if not re.fullmatch(r"\d{8}[A-Z]{4}\d"+str(year),key):
                raise ValueError(key)
            try:
                game=kbo.convert(rows,names=names,source=config.SOURCE)
            except ValueError as err:
                excluded.append(dict(id=key,reason=str(err).removeprefix(key+": ")))
                continue
            node.stdin.write(json.dumps(game,separators=(",",":"),ensure_ascii=False,allow_nan=False)+"\n")
            node.stdin.flush()
            line=node.stdout.readline()
            if not line:
                raise RuntimeError("JS parser stopped")
            parsed=json.loads(line)
            if parsed.get("id")!=key:
                raise ValueError((key,parsed))
            accepted.append(parsed)
        node.stdin.close()
        if node.wait(timeout=20):
            raise RuntimeError("JS parser failed")
    db.close()
    if len(accepted)+len(excluded)!=720:
        raise ValueError("year incomplete")
    save(dest,dict(year=year,revision=revision,accepted=accepted,excluded=excluded))
    print("import",year,len(accepted),len(excluded),flush=True)


def totals(year):
    db=duckdb.connect(config={"threads":1})
    db.from_parquet(str(RAW/"kbo/v0"/f"kbo_pbp_{year}.parquet")).create_view("pitches")
    rows=db.sql("""
      with pa as (
        select game_pk,at_bat_number,last(events order by pitch_number) as entry,
          count(*) filter(where pitch_number>0) as delivered,count(*) as eventsTotal,
          last(post_away_score order by pitch_number) as scoreA,last(post_home_score order by pitch_number) as scoreH,
          last(post_outs order by pitch_number)-first(outs_when_up order by pitch_number) as added
        from pitches group by game_pk,at_bat_number
      ) select game_pk,count(*) as slots,count(entry) as bf,sum(delivered) as pitches,sum(added) as outs,
        max(at_bat_number)-count(*) as skipped,sum(eventsTotal) as rawCounts,
        last(scoreA order by at_bat_number) as rawA,last(scoreH order by at_bat_number) as rawH,
        count(*) filter(where entry in ('single','double','triple','home_run')) as hits,
        count(*) filter(where entry='home_run') as hr,
        count(*) filter(where entry in ('walk','hit_by_pitch')) as bbh,
        count(*) filter(where entry='strikeout') as so,
        count(*) filter(where entry not in ('walk','hit_by_pitch','sac_fly','sac_bunt','catcher_interference')) as ab
      from pa group by game_pk
    """)
    cols=rows.columns
    results={row[0]:dict(zip(cols[1:],row[1:],strict=True))for row in rows.fetchall()}
    db.close()
    return results


def keybook(year):
    source=load(RAW/"scorebook"/f"{year}.json")
    games=source if isinstance(source,list) else source["games"]
    book={}
    for g in games:
        if g["status"]["detailedState"]!="Final":
            continue
        pk=g["gamePk"]
        if pk in book or pk[:8]!=g["officialDate"].replace("-",""):
            raise ValueError((pk,g["officialDate"]))
        for idx,role in enumerate(("away","home")):
            if g["teams"][role]["team"]["abbrev"]!=TEAMS[pk[8+2*idx:10+2*idx]]:
                raise ValueError((pk,"team mapping"))
        if g.get("isPostseason"):
            raise ValueError("not regular season")
        book[pk]=[g["teams"][side]["score"]for side in ("away","home")]
    if len(book)!=720:
        raise ValueError("finished schedule incomplete")
    return book,len(games)-len(book)


def compare(year):
    doc=load(CACHE/TAG/f"{year}.json")
    results,removed=keybook(year)
    stats=totals(year)
    keys=[q["id"]for q in doc["accepted"]+doc["excluded"]]
    if set(keys)!=set(stats) or {k[:-4]for k in keys}!=set(results)or len(keys)!=720:
        raise ValueError("not exactly one game per key")
    rawCount=0
    recorded={}
    for key,record in stats.items():
        rawCount+=record.pop("rawCounts")
        recorded[key]=[record.pop("rawA"),record.pop("rawH")]
    rawMatch=sum(recorded[k]==results[k[:-4]]for k in stats)
    held=[dict(g,final=recorded[g["id"]],external=results[g["id"][:-4]]) for g in doc["excluded"]]
    exact=[]
    winners=[]
    discrepancies=[]
    rows=[]
    counts=collections.Counter()
    for game in doc["accepted"]:
        k=game["id"]
        match=k[:-4]
        score=results[match]
        away,home=[kbo.TEAMS[k[i:i+2]]for i in (8,10)]
        if (game["away"],game["home"])!=(away,home):
            raise ValueError((k,"team order"))
        winner=None if score[0]==score[1]else away if score[0]>score[1]else home
        reference=stats[k]
        reference["outs"]+=reference.pop("skipped")
        actual=dict(game["totals"],slots=game["slots"])
        exact.append(score==game["score"])
        winners.append(winner==game["winner"])
        if reference!=actual:
            discrepancies.append(dict(id=match,expected=reference,actual=actual))
        counts.update(actual)
        counts.update({key:game[key]for key in ("scoring","unresolvedScorer","unresolvedRbi","runnerOut","batters","pitchers")})
        rows.append(dict(id=match,score=game["score"],reference=score,scoreOK=exact[-1],winnerOK=winners[-1],
                         countsOK=reference==actual))
    out=dict(year=year,listed=len(keys),nonFinal=removed,matched=len(rows),excluded=held,rawRows=rawCount,rawMatch=rawMatch,
             score=sum(exact),winner=sum(winners),countDifferences=discrepancies,counts=dict(counts),rows=rows)
    save(OUT/TAG/f"{year}.json",out)
    print(year,len(rows),sum(exact),sum(winners),len(discrepancies),[r for r in rows if not r["scoreOK"]][:4])


if __name__=="__main__":
    rev=guard(TAG,[HERE/"kbo_reader.mjs",BASEBALL.parent/"scripts/kbo_convert.py",BASEBALL.parent/"scripts/kbo_games.py",
                   *(BASEBALL/"public").glob("*.mjs")])
    for year in YEARS:
        predict(year,rev)
    for year in YEARS:
        compare(year)

