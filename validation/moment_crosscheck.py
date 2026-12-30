"""Independent history, board and alarm checks; use raw intervals as a second calculation."""
from __future__ import annotations

from collections import Counter, deque
import time
import numpy as np
from scipy.optimize import linear_sum_assignment
from common import OUT,HERE,save,load,guard
import moment_alarm as trial
import moment_model as trained
import moment_source as inputs
from moment_source import FORMS, require

TAG="moment-check"


def version():
    return guard(TAG,[HERE/("moment_"+n+".py") for n in
        ("source","model","alarm","hits","stream","crosscheck")]+[HERE/"MOMENTS.md"])


def best(ledger):
    if not ledger or not max(ledger.values()):
        return None,0
    first = sorted(((n,k) for k,n in ledger.items()),reverse=True)[:2]
    diff = first[0][0]-(first[-1][0] if len(first)==2 else 0)
    return (first[0][1] if diff else None),diff


def links(changes, emitted, level, other):
    # Adjust forbidden cost so cardinality always dominates total delay.
    refs = [r for r in changes if r["before"]!=r["after"]]
    limit = 120000
    invalid = limit*(len(refs)+len(emitted)+1)
    cost = np.full((len(refs),len(emitted)),invalid,dtype="i8")
    for i,mark in enumerate(refs):
        for j,call in enumerate(emitted):
            delay=call["ms"]-mark["ms"]
            if (mark["period"]!=call["period"] or (mark["team"]!=call["team"])!=other or
                delay<0 or delay>limit or call["id"]<=mark["id"]):
                continue
            if level in ("target","both") and mark["after"]!=call["after"]:
                continue
            if level=="both" and mark["before"]!=call["before"]:
                continue
            cost[i,j]=delay
    u,v=linear_sum_assignment(cost)
    matched=cost[u,v]
    return int((matched<invalid).sum())


def verify(a, record, raw, votes):
    count=Counter()
    all_calls=[]
    for side in (0,1):
        tape=deque()
        ledger=Counter()
        total=0
        period=0
        trail=deque(maxlen=3)
        posted=raw["initial"][side]
        for j,(event,row,state) in enumerate(zip(raw["rows"],record["signals"][side],record["board"][side],strict=True)):
            clock=event["ms"]
            role=int(event["team"]!=side)
            if event["period"]!=period:
                period=event["period"]
                tape.clear()
                ledger.clear()
                total=0
                trail.clear()
            if a=="lab":
                cell=votes[j,role]
                new={FORMS[int(k)]:int(cell[k]) for k in np.flatnonzero(cell)}
            else:
                p=event["app"][role]
                new={p:1} if p else {}
            if new:
                tape.append((clock,new))
                ledger.update(new)
                total+=sum(new.values())
            while tape and (len(tape)>24 or clock-tape[0][0]>120000):
                _,old=tape.popleft()
                ledger.subtract(old)
                total-=sum(old.values())
            single,_=best(new)
            first,diff=best(ledger)
            if len(tape)<4:
                first=None
            expected = [event["id"],period,clock,role,single,first,bool(new),diff,total,len(tape)]
            require(row==expected, "reconstructed cumulative vote")
            if new and first and 100*diff>=record["cut"]*total and first!=posted:
                if trail and (trail[-1][1]!=first or clock-trail[0][0]>60000):
                    trail.clear()
                trail.append((clock,first))
                if len(trail)==3:
                    all_calls.append((event["id"],side,posted,first,trail[0][0]))
                    posted=first
                    trail.clear()
            else:
                trail.clear()
            require(posted==state,"independent posting")
            count["samples"]+=1
    require(sorted(all_calls)==[(q["id"],q["team"],q["before"],q["after"],q["start"]) for q in record["alerts"]],
            "different alarms")
    for level in ("time","target","both","swapped"):
        n=links(raw["shifts"],record["alerts"],"target" if level=="swapped" else level,level=="swapped")
        require(n==record["score"][level],"assignment count: "+level)
        count["links"]+=1
    count["alarms"]=len(all_calls)
    return count


def run():
    start=time.monotonic()
    base,model,rev=inputs.version(),trained.version(),trial.version()
    check=version()
    for g in inputs.SECTORS:
        sector=trained.split(g)
        manifest=trained.manifest(sector,base,model)
        configs=trial.settings(g,rev)
        totals={a:Counter() for a in trial.ARMS}
        for k in sector["test"]:
            raw=inputs.read(k,base)
            votes=trained.read(sector,manifest,k,raw)
            for a in trial.ARMS:
                log=trial.read(k,a,configs[a],len(raw["rows"]))
                totals[a].update(verify(a,log,raw,votes))
        save(OUT/TAG/(g+".json"),dict(code=check,groups=totals))
        print(g,{a:dict(v) for a,v in totals.items()},round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":
    run()

