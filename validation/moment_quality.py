"""Post-run audit of 360 frames with more than ten in-bounds, non-keeper markers."""
from __future__ import annotations
from collections import Counter
from itertools import combinations
import math

from common import HERE, OUT, load, save, guard
from moment_source import require
import moment_source as src
import moment_alarm as trial
import moment_score as mx
import layout

TAG = "moment-quality"


def revision():
    return guard(TAG,[HERE/p for p in ("moment_quality.py", "moment_source.py","moment_score.py",
                                        "moment_stream.py","moment_alarm.py","MOMENT_COVERAGE.md")])


def inspect(shot, role, n):
    # Count directly in the original 120-by-80 coordinates. No guesses about who is missing.
    same = [p for p in shot["freeze_frame"] if p["teammate"] == (role==0)]
    on = [p for p in same if 0<=p["location"][0]<=120 and 0<=p["location"][1]<=80]
    positions = [p["location"] for p in on if not p["keeper"]]
    require(len(positions)==n>10,"different source count")
    keeper = sum(p["keeper"] for p in same)
    keeper_in = sum(p["keeper"] for p in on)
    identical = len(positions)-len(set(map(tuple,positions)))
    distances = [math.hypot((a[0]-b[0])*105/120,(a[1]-b[1])*68/80) for a,b in combinations(positions,2)]
    return dict(inField=n, allMarkers=len(same), inside=len(on), keeper=keeper,
                insideKeeper=keeper_in, same=identical, closestM=round(min(distances),4))


def audit(raw, parameters):
    excess = [(i,role,n) for i,q in enumerate(raw["rows"]) for role,n in enumerate(q["counts"]) if n>10]
    if not excess:
        return [],{}
    games, shots = layout.files(raw["key"],"stats360")
    events = {e["index"]:e["id"] for e in load(games)}
    coords = {s["event_uuid"]:s for s in load(shots)}
    runs = {a:trial.read(raw["key"],a,parameters[a],len(raw["rows"])) for a in mx.ARMS}
    details = []
    count = {a:Counter() for a in mx.ARMS}
    for i,role,n in excess:
        q = raw["rows"][i]
        team = q["team"]^role
        where = coords[events[q["id"]]]
        r = dict(key=raw["key"],sector=raw["sector"],period=q["period"],team=team,id=q["id"],role=role,
                 **inspect(where,role,n))
        gold = q["truth"][role]
        for a,run in runs.items():
            s = run["signals"][team][i]
            require(not s[6] and not s[4] and s[3]==role and s[0]==q["id"],"new vote in out-of-range frame")
            c = count[a]
            c.update(n=1,carry=int(bool(s[5])))
            for k,v in zip(mx.CHOICES,[s[4],s[5],run["board"][team][i],raw["initial"][team]],strict=True):
                c[k+"Calls"]+=int(bool(v))
                c[k+"Hit"]+=int(v==gold)
                c[k+"Line"]+=int(bool(v) and v[0]==gold[0])
        details.append(r)
    return details,count


def split_groups(d, extra):
    require(extra["code"]==revision() and extra["original"]==d["code"],"different audit")
    for name,g in d["groups"].items():
        for a in mx.ARMS:
            z = g[a]["scopes"]
            tail = extra["stats"][name][a]
            original = z.pop("ten")  # legacy bucket used under5, partial, else
            z["excess"] = {k:tail.get(k,0) for k in original}
            z["ten"] = {k:v-z["excess"][k] for k,v in original.items()}
            require(min(z["ten"].values())>=0 and not z["excess"]["fresh"]
                    and mx.total(z[k] for k in ("under5","partial","ten","excess"))==z["all"],"visibility groups")
    rows=extra["rows"]
    require(len(rows)==d["groups"]["all"]["lab"]["scopes"]["excess"]["n"]==287 and
            len({(q["key"],q["team"],q["id"])for q in rows})==len(rows),"coverage match")
    d["quality"]=rows
    return d


def run():
    d=mx.collect()
    sig=revision()
    base,ver=src.version(),trial.version()
    splits={k:trial.settings(k,ver) for k in mx.SECTORS}
    stats={k:{a:Counter() for a in mx.ARMS} for k in d["groups"]}
    all_rows=[]
    for key in src.inventory():
        raw=src.read(key,base)
        group=raw["sector"]
        rows,counts=audit(raw,splits[group])
        if rows:
            all_rows.extend(rows)
            for k in ("all",group):
                for a in mx.ARMS:
                    stats[k][a].update(counts[a])
    data=dict(code=sig,original=d["code"],stats=stats,rows=all_rows)
    split_groups(d,data)
    save(OUT/TAG/"quality.json",data)
    print(len({r["key"] for r in all_rows}),len(all_rows),Counter((r["inField"],r["keeper"],r["insideKeeper"]) for r in all_rows))
    print("markers > 11",sum(r["allMarkers"]>11 for r in all_rows),"exact overlap",sum(r["same"]>0 for r in all_rows))
    print(d["groups"]["all"]["lab"]["scopes"]["excess"])


if __name__=="__main__":
    run()

