"""Aggregate pose tests by sample cadence without treating phases as new pitches."""
from __future__ import annotations

from common import load
import diamond_results as flight
import diamond_poses as poses
import diamond_order as order

TAGS = (flight.RESULT.parent.name, poses.TAG, order.RESULT.parent.name)
ROOTS = ("clean", "other", "combined")


def ensure(ok):
    if not ok:
        raise ValueError("inconsistent throw counts")


def first(rows, mode, hz, index, side, population):
    counts = dict(trials=0, passed=0, stable=0, some=0, missing=0, strideCue=0,
                  armCue=0, legs=0, right=0, correct=0, wrong=0, held=0,
                  left=0, shownAll=0, correctAll=0, changed=0, withCue=0)
    times=[]
    steps = 60//hz
    for r in rows:
        a = r["out"][index]
        ensure((a["mode"],a["fps"],len(a["first"]))==(mode,hz,steps))
        values = a["first"]
        counts["trials"] += steps
        counts["passed"] += sum(x is not None for x in values)
        counts["stable"] += int(all(values))
        counts["some"] += int(any(values))
        counts["missing"] += a["missing"]
        for v in values:
            if v is not None:
                ensure("followThrough" in v and -20<=v[0]<=120)
                times.append(v[0]*1000/60)
                counts["legs"]+=int("legLift" in v)
                counts["armCue"]+=int("arms" in v)
                counts["strideCue"]+=int("stride" in v)
        if mode=="main":
            hand = r["hand"]
            calls=a["side"]
            ensure(hand in {"L","R"} and set(calls)<={"L","R","?"} and len(calls)==steps)
            counts["left" if hand=="L" else "right"]+=steps
            counts["correct"]+=calls.count(hand)
            counts["wrong"]+=calls.count("R" if hand=="L" else "L")
            counts["held"]+=calls.count("?")
            counts["shownAll"]+=int("?" not in calls)
            counts["correctAll"]+=int(set(calls)=={hand})
            counts["changed"]+=int({"L","R"}<=set(calls))
            counts["withCue"]+=sum(int(q is not None and d==hand) for q,d in zip(values,calls,strict=True))
    n=len(rows)
    ensure(0<=counts["stable"]<=counts["some"]<=n and
           counts["passed"]==len(times)<=counts["trials"]==n*steps)
    if mode=="main":
        ensure(counts["correct"]+counts["wrong"]+counts["held"]==counts["trials"])
    return dict(population=population, hand=side, mode=mode, hz=hz, phases=steps, clips=n,
                pitchers=len({r["pitcher"] for r in rows}), games=len({r["game"] for r in rows}),
                **counts, **flight.stats(times))


def moments(rows):
    records=[]
    for population in ROOTS:
        for side in ("all","R","L"):
            group=[r for r in rows if (population=="combined" or r["clean"]==(population=="clean"))
                   and side in ("all",r["hand"])]
            ensure(bool(group))
            for i,(mode,hz) in enumerate(poses.ARMS):
                records.append(first(group,mode,hz,i,side,population))
    return records


def collect():
    flights=flight.read()
    inventory, rows=poses.read()
    cues=moments(rows)
    direct=load(order.RESULT)
    ensure(direct["source"]==order.version())
    for info in direct["rows"]:
        cue=next(r for r in cues if r["hand"]=="all" and r["hz"]==10 and
                 r["population"]==("clean" if info["clean"] else "other") and r["mode"]==info["direction"])
        ensure(info["candidates"]==cue["passed"] and info["phases"]==cue["trials"])
        if info["kind"]=="cue":
            ensure(info["some"]==cue["some"] and info["stable"]==cue["stable"])
    for r in flights["summary"]:
        ensure(0<=r["close5"]<=r["close10"]<=r["close20"]<=r["sample"])
        if r["hand"]==r["code"]=="all" and r["arm"]!="axis":
            chosen=[g for g in flights["games"] if r["stage"] in ("all",g["stage"]) and r["arm"]==g["arm"]]
            for k in ("sample","close5","close10","close20","closer","equal","better"):
                ensure(sum(q[k] for q in chosen)==r[k])
        if r["history"] and r["arm"]=="personal":
            base=next(x for x in flights["summary"] if x["history"] and x["arm"]=="axis"
                      and all(x[k]==r[k] for k in ("stage","hand","code")))
            ensure(all(r[k]==base[k] for k in ("sample","pitchers","games")))
    return dict(flight=flights, body=dict(inventory=inventory["inventory"], overlap=inventory["overlap"],
                                         cues=cues, direction=direct["rows"]))


def tables(results):
    f=results["flight"]
    p=results["body"]
    windows=[]
    for item in f["coverage"]:
        data={k:v for k,v in item.items() if k not in ("duration","internal","observations")}
        data.update({k+"_"+q:v for k in ("duration","internal") for q,v in item[k].items()})
        windows.extend(dict(**data, **r) for r in item["observations"])
    return {
        "throw-plate.csv": f["summary"],
        "throw-calendar.csv": f["games"],
        "throw-resolution.csv": [dict(arm=r["arm"],n=r["n"],unit=unit,**r[field])
                                 for r in f["numerical"] for field, unit in (("delta","cm"),("ms","ms"))],
        "throw-duration.csv": windows,
        "throw-inputs.csv": [dict(**row, **p["overlap"]) for row in p["inventory"]],
        "throw-cues.csv": p["cues"],
        "throw-order.csv": p["direction"],
    }
