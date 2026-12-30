"""Public Retrosheet play and scorebook sources, used only for aggregate comparisons.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter
import csv
import io
from itertools import groupby
import zipfile

from common import OUT, RAW, HERE, file_hash, guard, load

NOTICE = 'The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".'
YEARS = (2017,2021)
POST = ("wildcard","divisionseries","lcs","worldseries")
TOTAL = {2017:2469, 2021:2467}
ACTUAL = "BCFHIKLMOPQRSTUXY"
VIRTUAL = "AVN"
REMOVED = "+*.123>"
SHEETS = ("plays","batting","pitching","gameinfo","teamstats","allplayers")


def require(condition, note="Retro sequence mismatch"):
    if not condition:
        raise ValueError(note)


def input_path(year):
    require(year in YEARS)
    key=f"retrobook/{year}.zip"
    entry=load(OUT/"retrobook-inputs.json")[key]
    path=RAW/key
    require(entry["size"]==path.stat().st_size and entry["digest"]==file_hash(path),
            "Retrosheet edition changed")
    return path


def signature():
    return guard("retro-source",[HERE/"RETRO_INPUT.md",HERE/"retro_source.py"])


def rows(year, sheet):
    require(sheet in SHEETS)
    with zipfile.ZipFile(input_path(year)) as z:
        name=f"{year}{sheet}.csv"
        require(z.namelist().count(name)==1 and z.getinfo(name).file_size<400_000_000)
        with z.open(name) as f:
            for r in csv.DictReader(io.TextIOWrapper(f, encoding="latin1",newline="")):
                require(None not in r and r.get("stattype","value")=="value", "unexpected record")
                yield r


def fixtures(year):
    games={r["gid"]:r for r in rows(year,"gameinfo")}
    require(len(games)==TOTAL[year] and all(r["gametype"] in (*POST,"regular","allstar")
            and str(year)==r["season"] for r in games.values()),"schedule")
    return games


def before(code, balls, strikes):
    if code in "BIPV":
        balls+=1
    elif code in "FR":
        strikes=max(strikes, min(strikes+1,2))
    elif code in "ACKLMOQST":
        strikes+=1
    elif code not in "HNXYU":
        raise ValueError("unmapped action")
    return balls,strikes


def counted(sequence):
    pitches=[]
    balls=strikes=0
    for code in sequence:
        if code in REMOVED:
            continue
        if code in ACTUAL:
            pitches.append((code,balls,strikes))
        balls, strikes=before(code,balls,strikes)
    return pitches


def read_sequence(row, prior=""):
    sequence=row["pitches"]
    n=int(row["nump"] or 0)
    parsed=counted(sequence)
    full="".join(c for c,_,_ in parsed)
    require(0<=n<=len(parsed), "more pitches than symbols")
    prior_ok=full.startswith(prior)
    dot=sum(c in ACTUAL for c in sequence.rsplit(".",1)[-1])
    updated=len(full)-(len(prior) if prior_ok else 0)
    pitches=parsed[-n:] if n else []
    ref=(int(row["balls"]),int(row["strikes"])) if row["balls"] and row["strikes"] else None
    ends=bool(sequence and sequence[-1] in ACTUAL)
    bad=bool(n and ref and pitches[-1][1:]!=ref)
    marks=Counter(rows=1, pitches=n, zero=int(n==0), inherited=int(bool(prior)),
                  noCount=int(not row["nump"]), dot=int(dot!=n), changed=int(not prior_ok),
                  mismatch=int(n!=updated), unusual=int(not prior_ok or n!=updated),
                  countSeen=int(n>0 and bool(ref)),
                  countDiff=int(bad), finalActual=int(bool(n and ref and ends)),
                  finalDiff=int(bad and ends),
                  invalid=sum(not (0<=b<=3 and 0<=s<=2) for _,b,s in pitches))
    return full,pitches,marks


def sequence(plays):
    prior=""
    location=None
    stats=Counter()
    for k,r in enumerate(plays,1):
        require(int(r["pn"])==k,"missing play")
        entry=r["inning"],r["top_bot"]
        if entry!=location:
            prior=""
        current,value,marks=read_sequence(r,prior)
        r["_pitches"]=value
        r["_unusual"]=bool(marks["unusual"])
        stats.update(marks)
        prior="" if r["pa"]=="1" or r["outs_post"]=="3" else current
        location=entry
    return stats


def slate(year, subset=None):
    info=fixtures(year)
    seen=set()
    for gid,group in groupby(rows(year,"plays"),key=lambda r:r["gid"]):
        require(gid in info and gid not in seen, "play log order")
        seen.add(gid)
        if subset is not None and gid not in subset:
            continue
        plays=list(group)
        plays.sort(key=lambda r:int(r["pn"]))
        dates=list(dict.fromkeys(r["date"] for r in plays))
        scheduled=[info[gid]["date"]]
        if info[gid]["suspend"]:
            scheduled.append(info[gid]["suspend"])
        require(dates==scheduled and dates==sorted(dates) and
                [r["date"] for r in plays]==sorted(r["date"] for r in plays),"date mismatch")
        audit=sequence(plays)
        audit["resumed"]=sum(r["date"]!=scheduled[0] for r in plays)
        yield info[gid],plays,audit
    require(seen==set(info) and (subset is None or set(subset)<=seen),"unknown games")


def schedule_checks(year):
    totals=Counter()
    selected=[]
    for info,group,counts in slate(year):
        totals.update(counts)
        if counts["unusual"] or counts["invalid"]:
            selected.append((info["gid"], counts["unusual"], counts["invalid"]))
    print(year, totals, selected[:20])


if __name__=="__main__":
    for year in YEARS:
        schedule_checks(year)
