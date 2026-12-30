"""Feed the real reporting code and independently check every exported line."""
from __future__ import annotations

import argparse
from collections import Counter
import contextlib
import csv
import io
import json
import subprocess
import time

from common import CACHE, HERE, OUT, SOCCER, guard, load, save
from fixture_events import PERIODS, TYPES, normal, read_sb, read_wy, wy_players
from fixture_profile import wyscout
from fixture_sources import SB, sb_map, wy_map, wy_names

TAG="wire-events"
KINDS=("wy","sb")
SIZES=dict(wy=1941,sb=3961)


def signature():
    return guard(TAG,[HERE/n for n in ("WIRE.md","fixture_sources.py","fixture_events.py","fixture_profile.py",
                                   "fixture_run.py","fixture_app.mjs")]+list((SOCCER/"web").glob("*.mjs")))


@contextlib.contextmanager
def engine():
    args=["node",str(HERE/"fixture_app.mjs"),str(SOCCER/"web")]
    with subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf-8")as p:
        def call(item):
            p.stdin.write(json.dumps(item,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n")
            p.stdin.flush()
            answer=json.loads(p.stdout.readline())
            if answer["key"]!=item["key"]:raise ValueError("out of order")
            return answer
        try:
            yield call
        finally:
            p.stdin.close()
            if p.wait(timeout=30)!=0:
                raise RuntimeError("event tally process failed")


def safe_text(v):
    return "'"+v if v.lstrip().startswith(("=","+","-","@"))else v


def result(record,key,run):
    pkt,checks=record.packet(key)
    out=run(pkt)
    ev=pkt["events"]
    periods={}
    for p,s in out["phases"].items():
        chosen=[e for e in ev if PERIODS.index(e[1])<=int(p) and e[4]=="goal"]
        score=[sum(e[3]==side for e in chosen)for side in "HA"]
        assert s["known"]==score and s["raw"]==(score if chosen else None)
        periods[p]=s["known"]
    assert out["known"]==periods[str(len(periods))]
    goals=[e for e in ev if e[4]=="goal"]
    expected=sorted(set(e[0]for e in goals))
    assert [t[0]for t in out["checkpoints"]]==expected
    for instant,before,after in out["checkpoints"]:
        for v,condition in ((before,lambda t:t<instant),(after,lambda t:t<=instant)):
            prior=[g for g in goals if condition(g[0])]
            assert v==([sum(g[3]==s for g in prior)for s in "HA"]if prior else None)
    checks_ok=Counter(clock=len(expected),periods=len(periods))
    teams={name:[out["teams"][s][name]for s in "HA"]for name in TYPES}
    for k,row in teams.items():
        assert row==[record.totals[(s,k)]for s in "HA"]
    counts=Counter()
    per_person=[]
    for player in out["players"]:
        side=player["side"]
        name=normal(player["name"])
        ids=record.affiliations.get((side,name),set())
        assert ids
        actor=next(iter(ids)) if len(ids)==1 else None
        assert player["actions"]==player["reviewed"]==sum(player.get(k,0)for k in TYPES)
        for k in TYPES:
            if player.get(k):counts[(side,name,k)]+=player[k]
        fields={k:player[k]for k in ("goal","assist","yellow","red","sub")if player.get(k)}
        if fields:
            per_person.append(dict(side=side,pid=actor,no=player["no"],**fields))
    if counts!=record.players:
        raise ValueError(("aggregation drift",key,counts-record.players,record.players-counts))
    checks_ok["grouped"]=sum(counts.values())
    exported=csv.reader(io.StringIO(out.pop("csv").removeprefix("\ufeff"),newline=""))
    header=next(exported)
    assert len(header)==15 and header[3:8]==["경기 시각","유형","팀","선수","등번호"]
    for n,(event,row,entry,no)in enumerate(zip(ev,exported,out["list"],checks,strict=True)):
        t,period,minute,side,kind,name=event
        ident,number,src=entry
        assert ident=="e"+str(n)
        if no:checks_ok["expectedNumber"]+=1
        if number:
            assert src=="lineup"
            checks_ok["foundNumber"]+=1
            checks_ok["rightNumber"]+=int(number==no)
        compare=[period+" "+minute,out["types"][kind],safe_text(record.teams["HA".index(side)]),safe_text(name),number]
        if len(row)!=15 or abs(float(row[1])-t)>1e-6 or row[3:8]!=compare:
            raise ValueError(("CSV discrepancy",key,n))
        if row[11:13]!=["직접 기록","확인"]:raise ValueError("export status")
        checks_ok["csv"]+=1
    assert checks_ok["csv"]==sum(sum(s)for s in teams.values())==len(ev)
    assert teams["goal"]==out["known"]
    return dict(raw=out["raw"],known=out["known"],winner=out["winner"],periods=periods,
                checks=checks_ok,totals=teams,diagnostic=record.diagnostics,shoot=record.shoot,
                special=record.actions,people=per_person)


def path(kind,key):
    return CACHE/TAG/kind/(str(key)+".json")


def load_row(kind,key,revision):
    row=load(path(kind,key))
    if (row["key"],row["kind"],row["revision"])!=(key,kind,revision):raise ValueError("source identity")
    return row


def run_games(kind,only=None):
    checks=load(OUT/f"wire-{kind}-status.json")["rows"]
    if len(checks)!=SIZES[kind]:raise ValueError("unexpected source inventory")
    selected={int(key)for key,q in checks.items()if not q.get("invalid") and (not only or int(key)in only)}
    if only and set(only)!=selected:raise ValueError("unknown game")
    revision=signature()
    start=time.monotonic()
    def pending():
        if kind=="wy":
            games={r["wyId"]:r for r in wy_map().values()}
            teams,players=wy_names(),wy_players()
            for key,series in wyscout():
                if key not in selected or path(kind,key).exists():continue
                yield key,read_wy(games[key],series,teams,players)
        else:
            for key,fixture in sb_map().items():
                if key not in selected or path(kind,key).exists():continue
                yield key,read_sb(fixture,load(SB/f"events/{key}.json"),load(SB/f"lineups/{key}.json"))
    if any(not path(kind,k).exists()for k in selected):
        with engine()as process:
            for i,(key,record) in enumerate(pending(),1):
                if record.diagnostics["raw"]!=checks[str(key)]["total"]:
                    raise ValueError("source count")
                data=result(record,key,process)
                save(path(kind,key),dict(key=key,kind=kind,revision=revision,**data))
                if i==1 or not i%100:
                    print(kind,i,key,round(time.monotonic()-start,1),flush=True)
    totals=Counter()
    diagnostics=Counter()
    for key in sorted(selected):
        r=load_row(kind,key,revision)
        totals.update(r["checks"])
        diagnostics.update(r["diagnostic"])
    print(kind,len(selected),totals,diagnostics,flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--kind",choices=KINDS,nargs="+",default=KINDS)
    cli.add_argument("--only",type=int,nargs="+")
    opt=cli.parse_args()
    for source in opt.kind:
        run_games(source,opt.only)

