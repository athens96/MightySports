"""Replay per-player rows without using names as identities.

The product emits a human-readable name and does not preserve the provider's
player ID. A second in-memory copy uses unique ID tokens as the display names.
Only after exact numeric/team/order equality is established can these keys be
attached to the untouched JS parser's output. No external season label is read.
"""
from __future__ import annotations

from collections import Counter,defaultdict
from pathlib import Path
import contextlib
import json
import re
import subprocess

import duckdb

from common import BASEBALL,CACHE,HERE,OUT,RAW,file_hash,guard,load,save
from kbo import YEARS,config,kbo,read_rows

TAG="kbo-lines"
BAT=("ab","hits","hr","so","bbh","runs","rbi")
PIT=("bf","hits","hr","so","bbh","outs","pitches")
FIELDS={"batters":BAT,"pitchers":PIT}
BASES=("on_1b","on_2b","on_3b","post_on_1b","post_on_2b","post_on_3b")


@contextlib.contextmanager
def parser():
    with subprocess.Popen(["node",str(HERE/"kbo_lines.mjs"),str(BASEBALL/"public/analysis.mjs")],
               stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf8")as child:
        def parse(game):
            child.stdin.write(json.dumps(game,separators=(",",":"),ensure_ascii=False,allow_nan=False)+"\n")
            child.stdin.flush()
            read=json.loads(child.stdout.readline())
            if read["id"]!=game["game"]["id"]or any(read[k]!=game[k]for k in FIELDS):
                raise ValueError("unstable archive parser output")
            return read
        try:
            yield parse
        finally:
            child.stdin.close()
            if child.wait(timeout=30):
                raise RuntimeError("parser failed")


def involved(rows):
    batting={r[f]for r in rows for f in ("batter",*BASES)if r[f]}
    pitching={r["pitcher"]for r in rows}
    if not all(re.fullmatch(r"[A-Za-z0-9_-]{2,24}",k)for k in batting|pitching):
        raise ValueError("unexpected player ID format")
    return dict(batters=batting,pitchers=pitching)


def tagged(rows):
    pool=involved(rows)
    names={k:"T"+k for k in pool["batters"]|pool["pitchers"]}
    clean=[dict(r,batter_name=names[r["batter"]],pitcher_name=names[r["pitcher"]])for r in rows]
    return kbo.convert(clean,names=names,source=config.SOURCE)


def bind(parsed,tokens,rows):
    allowed=involved(rows)
    output={}
    for role,fields in FIELDS.items():
        found={}
        for line,other in zip(parsed[role],tokens[role],strict=True):
            name=other["name"]
            key=name[1:]
            if not name.startswith("T")or key not in allowed[role] or key in found:
                raise ValueError("athlete could not be bound uniquely")
            if dict(line,name=name)!=other:
                raise ValueError("display change affected results")
            if any(line[f]is not None and (type(line[f])!=int or line[f]<0)for f in fields):
                raise ValueError("negative or non-integer total")
            found[key]={f:line[f]for f in fields}
        output[role]=found
    return output


def predict(year,revision,root_rev,parse):
    path=CACHE/TAG/(str(year)+".json")
    if path.is_file():
        if load(path)["revision"]!=revision:
            raise ValueError("different version")
        return
    base=load(CACHE/"kbo"/f"{year}.json")
    if base["revision"]!=root_rev:
        raise ValueError("different KBO implementation")
    expected={r["id"]:r for r in base["accepted"]}
    excluded={r["id"]:r["reason"]for r in base["excluded"]}
    data=RAW/"kbo/v0"/f"kbo_pbp_{year}.parquet"
    if file_hash(data)!=config.SEASONS[year]:
        raise ValueError("unexpected parquet")
    db=duckdb.connect(config={"threads":1})
    db.from_parquet(str(data)).create_view("pitches")
    athletes={role:defaultdict(dict)for role in FIELDS}
    appearances={role:Counter() for role in FIELDS}
    missing={role:set()for role in FIELDS}
    seen=set()
    for key,names,rows in read_rows(db):
        if key in seen:
            raise ValueError("duplicate")
        seen.add(key)
        try:
            raw=kbo.convert(rows,names=names,source=config.SOURCE)
        except ValueError as err:
            if excluded.get(key)!=str(err).removeprefix(key+": "):
                raise
            for name,ids in involved(rows).items():
                missing[name].update(ids)
            continue
        parsed=parse(raw)
        got=bind(parsed,tagged(rows),rows)
        for field,n in expected[key]["totals"].items():
            role="batters"if field in BAT else "pitchers"
            if sum(q[field]for q in got[role].values())!=n:
                raise ValueError(("unreconciled game total",key,field))
        for role,lines in got.items():
            for pid,stats in lines.items():
                appearances[role][pid]+=1
                entry=athletes[role][pid]
                for f,x in stats.items():
                    prev=entry.get(f,0)
                    entry[f]=None if x is None or prev is None else prev+x
    db.close()
    if seen!=(set(expected)|set(excluded)):
        raise ValueError("missing games")
    result={k:dict(totals=athletes[k],inHeld=sorted(missing[k]),appearances=appearances[k])for k in FIELDS}
    save(path,dict(**result,year=year,revision=revision,accepted=len(expected),excluded=len(excluded)))
    print("season",year,len(expected),len(excluded),[(k,len(v),sum(appearances[k].values()))for k,v in athletes.items()],flush=True)


if __name__=="__main__":
    inputs=[BASEBALL.parent/"scripts/kbo_convert.py",BASEBALL.parent/"scripts/kbo_games.py",*(BASEBALL/"public").glob("*.mjs")]
    root_rev=guard("kbo",[HERE/"kbo_reader.mjs",*inputs])
    rev=guard(TAG,[HERE/"kbo_lines.mjs",Path(__file__),HERE/"kbo.py",*inputs])
    with parser()as parse:
        for year in YEARS:
            predict(year,rev,root_rev,parse)
