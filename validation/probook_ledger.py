"""Reconcile full names with the timed NBA books without looking at the PL-NBA annotations."""
from __future__ import annotations

from collections import Counter, defaultdict
import re

import duckdb

from common import CACHE, HERE, OUT, RAW, guard, load, save
from probook_source import books, checked, need, pin
import probook_box as box

TAG = "probooks-ledger"
SHOTS = "nba-shots/raw_merged/merged_dataset.parquet"
PLAY_IN = "0052400121"


def revision():
    return guard(TAG, [HERE / label for label in ("PROBOOKS_PAIR.md", "probook_source.py",
                                                  "probook_box.py", "probook_ledger.py")])


def tick(value):
    m = re.fullmatch(r"PT(\d\d)M(\d\d)\.(\d\d)S",value)
    need(m and int(m[2])<60 and int(m[3])%10==0,("shot time",value))
    return int(m[1])*600+int(m[2])*10+int(m[3])//10


def merged():
    meta = books()
    for path, record in pin("nba-shots").items():
        checked(path,record)
    found, blocks = defaultdict(list), defaultdict(set)
    ids = ",".join(str(int(k)) for k in meta)
    # The archive has one row for a blocked miss and another for the defender.
    sql = f"""SELECT gameId,actionId,actionNumber,EVENTNUM,period,clock,teamTricode,location,
                 PLAYER1_NAME,PLAYER2_NAME,SHOT_TYPE,SHOT_MADE_FLAG,actionType,shotResult,
                 personId,PLAYER1_ID,GAME_DATE,HTM,VTM,description
              FROM ledger WHERE gameId IN ({ids}) ORDER BY gameId,actionId"""
    with duckdb.connect(":memory:",config={"threads":1}) as db:
        db.read_parquet(str(RAW / SHOTS)).create_view("ledger")
        for row in db.execute(sql).fetchall():
            gid, seq, num, ev, q, clock, team, loc, name, helper, typ, flag, cat, outcome, aid, sid, date, h, a, txt = row
            game = str(gid).zfill(10)
            m = meta[game]
            need(num == ev, "event number")
            if cat is None:
                need(outcome is None and "BLOCK" in txt and num not in blocks[game],"additional block")
                blocks[game].add(num)
                continue
            side = {"h":"home","v":"away"}[loc]
            kind = {"1PT Free Throw":1, "2PT Field Goal":2, "3PT Field Goal":3}[typ]
            need(team == m[side] and aid == sid and name, "team and name")
            if kind != 1:
                need((str(int(date)),h,a) == (m["local"],m["home"],m["away"]), "archived date")
            made = {"Missed":False, "Made":True}[outcome]
            need(flag == int(made) and cat == ("Free Throw" if kind==1 else "Made Shot" if made else "Missed Shot"),
                 "attempt label")
            found[game].append(dict(serial=seq, number=num, clock=tick(clock), period=q, team=side, kind=kind,
                                    made=made, shooter=name, helper=helper))
    need(set(found)==set(meta)-{PLAY_IN},"third-source scope")
    return found, blocks


def resolve(names, value):
    if value is None:
        need(not names, "uncredited assist")
        return None
    pool = [s for s in names if box.norm(s)==box.norm(value)]
    need(len(pool)==1, ("full name",value,names))
    return pool[0]


def reconcile_one(meta, book, archive, blocked):
    summary = Counter(book["counts"])
    refs = book["log"]
    shots = []
    summary["archive"] = int(archive is not None)
    if archive is not None:
        need(len(archive)==len(refs), "attempt counts")
        need(all(b["serial"]>a["serial"] for a,b in zip(archive,archive[1:])), "action order")
        need(len(archive)==len({r["number"] for r in archive}),"unique shot log")
        need(blocked <= {r["number"] for r in archive if not r["made"] and r["kind"]!=1}, "blocked attempts")
        summary["inArchive"] = len(archive)
        summary["extra"] = len(blocked)
        summary["numberDrift"] = sum((a["period"],a["clock"]) != (b["period"],b["clock"])
                                     for a,b in zip(sorted(archive,key=lambda r:r["number"]), refs,strict=True))
    for i,b in enumerate(refs):
        if archive is not None:
            a = archive[i]
            need(all(a[k]==b[k] for k in ("clock","period","team","kind","made")), ("shot number",i))
            person, helper = resolve(b["names"],a["shooter"]), resolve(b["assists"],a["helper"])
            summary["thirdAgrees"] += 1
        else:
            need(meta["id"]==PLAY_IN and len(b["names"])==1 and len(b["assists"])<=1,"unresolved shorthand")
            person, helper = b["names"][0], b["assists"][0] if b["assists"] else None
        shots.append({**{k:b[k] for k in ("clock","period","team","kind","made")},
                      "who":person, "helper":helper})
    totals=defaultdict(Counter)
    for r in shots:
        f = r["kind"]>1
        q = totals[r["who"]]
        q["fga" if f else "fta"] += 1
        q["fgm" if f else "ftm"] += int(r["made"])
        q["pts"] += int(r["made"])*r["kind"]
        if r["kind"]==3:
            q["threeAttempts"] += 1
            q["threes"] += int(r["made"])
        if r["helper"]:
            totals[r["helper"]]["ast"] += 1
    final = book["final"]
    for person, line in final["players"].items():
        need(all(totals[person][k]==line[k] for k in box.SHOT_FIELDS), ("individual line",person))
    return dict(game=meta["id"], log=shots, summary=summary, final=final)


def run():
    found, blocks = merged()
    data = box.read()
    out = {k:reconcile_one(m,data[k],found.get(k),blocks[k]) for k,m in books().items()}
    totals = box.sum_fields(r["summary"] for r in out.values())
    save(CACHE/TAG/"by_game.json",dict(previous=box.revision(), version=revision(), data=out))
    save(OUT/TAG/"summary.json",totals)
    print(totals)


def read():
    data = load(CACHE/TAG/"by_game.json")
    need(data["previous"]==box.revision() and data["version"]==revision(),"ledger metadata")
    need(set(data["data"])==set(books()),"ledger coverage")
    return data["data"]


if __name__ == "__main__":
    run()
