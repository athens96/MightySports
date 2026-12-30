"""Direct comparison of the live formation functions to two kinds of reference.

Each score is based on exactly one observation. Time is used only to select
coordinates and to look up the contemporaneous label after inference.
"""
from __future__ import annotations

import argparse
from collections import Counter
import contextlib
import csv
import json
from pathlib import Path
import subprocess
import time

import numpy as np

from common import CACHE, HERE, OUT, SOCCER, file_hash, guard, load, save
import feeds
import snapshots

TAG = "layouts"
SOURCES = ("skill", "stats360")
ARMS = ("observed", "full")
DELTAS = (0, -5, 5)


def revision():
    return guard(TAG, [Path(__file__), HERE/"layout_core.mjs", HERE/"FORMATION.md", HERE/"feeds.py",
                       HERE/"snapshots.py", *(SOCCER/"web").glob("*.mjs")])


def games(source):
    if source == "skill":
        return {k:load(feeds.BASE/(k+".json"))["title"] for k in feeds.games() if feeds.source(k)=="skill"}
    inventory = snapshots.inventory()
    return {k:inventory[k] for k in load(OUT/"snapshot-completion.json")["included"]}


def files(key, source):
    if source == "skill":
        return [feeds.BASE/(key+".npz"), feeds.BASE/(key+".json"), feeds.SKILL/(key+"_dynamic_events.csv")]
    return [snapshots.BASE/folder/(key+".json") for folder in ("events","three-sixty")]


@contextlib.contextmanager
def engine():
    command = ["node", str(HERE / "layout_core.mjs"), str(SOCCER / "web")]
    with subprocess.Popen(command, text=True, encoding="utf-8", stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        def predict(key, batch):
            child.stdin.write(json.dumps(dict(key=key,batch=batch),allow_nan=False,separators=(",",":"))+"\n")
            child.stdin.flush()
            data = json.loads(child.stdout.readline())
            if (data["key"] != key or len(data["results"]) != len(batch) or data["limit"] != 8
                    or len(set(data["choices"])) != 12):
                raise ValueError("layout scorer response")
            return data
        try:
            yield predict
        finally:
            child.stdin.close()
            if child.wait(timeout=90) != 0:
                raise RuntimeError("layout worker stopped")


def release_events(key, meta):
    refs = []
    counts = Counter()
    seen = set()
    with files(key, "skill")[-1].open(encoding="utf-8-sig",newline="") as stream:
        for e in csv.DictReader(stream):
            if e["event_type"] != "player_possession" or e["end_type"] != "pass":
                continue
            if e["event_id"] in seen:
                raise ValueError("duplicate event ID")
            seen.add(e["event_id"])
            counts["passes"] += 1
            layout = e["defensive_structure"]
            flag = e["organised_defense"]
            if flag not in ("True", "False", "") or (flag=="True") != bool(layout):
                raise ValueError("inconsistent defence flag")
            if not layout:
                counts["unstructured" if flag == "False" else "unknown"] += 1
                continue
            if not layout.isdigit():
                raise ValueError(layout)
            defender = "A" if meta["sides"][e["team_id"]] == "H" else "H"
            refs.append(dict(event=e["event_id"], period=int(e["period"]), tick=int(e["frame_end"]),
                             side=defender, label="-".join(layout)))
    counts["labelled"] = len(refs)
    if counts["passes"] != len(refs) + counts["unstructured"] + counts["unknown"]:
        raise ValueError("missing pass")
    return refs, dict(counts)


def skill(key, predict):
    coords, about, _ = files(key, "skill")
    meta = load(about)
    if meta["key"] != key or meta["rate"] != 10 or meta["adapter"] != file_hash(HERE/"feeds.py"):
        raise ValueError("feed metadata")
    refs, summary = release_events(key, meta)
    players = [(i,p["side"],"keeper" if p["keeper"] else "player") for i,p in enumerate(meta["players"],1)]
    with np.load(coords,allow_pickle=False) as doc:
        ticks = {round(t*10):i for i,t in enumerate(doc["t"])}
        xy, flags, period = doc["xy"],doc["seen"],doc["period"]
        if len(ticks) != len(xy):
            raise ValueError("time collision")
    observations, ids = [], []
    for j, r in enumerate(refs):
        for delta in DELTAS:
            index = ticks.get(r["tick"] + delta)
            if index is None or period[index] != r["period"]:
                if delta == 0:
                    raise ValueError("missing release")
                continue
            pts = np.round(xy[index].astype("f8"),3)
            for mode in ARMS:
                people = []
                for i, side, role in players:
                    if not np.isfinite(pts[i,0]) or (mode=="observed" and not flags[index,i]):
                        continue
                    people.append([i,side,role,None,None,None,None,*pts[i].tolist()])
                f = dict(t=(r["tick"]+delta)/10, scene=r["period"], state="play", period=str(r["period"]),
                         map=True, calibrated=True, p=people, b=[], owner=None)
                observations.append([f, meta["directions"][r["period"]-1], [r["side"]]])
                ids.append((j,delta,mode))
    data = predict(key, observations)
    for (j,delta,mode), (value,) in zip(ids,data["results"],strict=True):
        refs[j].setdefault(mode,{})[str(delta)] = value
    return dict(counts=summary,rows=refs,choices=data["choices"],limit=data["limit"])


def registered(events, shots):
    by_id = {s["event_uuid"]:s for s in shots}
    if len(by_id) != len(shots):
        raise ValueError("duplicate freeze frame")
    lineup = {}
    rows, batch = [], []
    counts = Counter()
    for i,e in enumerate(events,1):
        if e["index"] != i:
            raise ValueError("unexpected event order")
        kind = e["type"]["name"]
        if kind in ("Starting XI","Tactical Shift"):
            team = e["team"]["id"]
            formation = "-".join(str(e["tactics"]["formation"]))
            if (kind == "Starting XI") != (team not in lineup) or len(lineup)>2:
                raise ValueError("invalid lineup change")
            if e["period"] > 4:
                counts["shootoutChanges"] += 1
                continue
            if team in lineup:
                counts["shifts"] += 1
                counts["changes"] += int(formation != lineup[team]["label"])
                first = lineup[team]["initial"]
            else:
                counts["starts"] += 1
                first = formation
            lineup[team] = dict(label=formation, initial=first, shifted=kind=="Tactical Shift")
            continue
        if kind != "Pass" or e["period"] > 4 or "type" in e["pass"]:
            continue
        counts["plain"] += 1
        shot = by_id.get(e["id"])
        if not shot:
            counts["missing"] += 1
            continue
        f, reason = snapshots.freeze(e,shot)
        if reason:
            counts["actorIssue"] += 1
            continue
        team = e["team"]["id"]
        other, = set(lineup) - {team}
        rows.append(dict(index=i, attack=dict(lineup[team]), defence=dict(lineup[other])))
        for athlete in f["p"]:
            if athlete[2] != "keeper":
                continue
            name = "passingGK" if athlete[1] == "H" else "opposingGK"
            counts[name] += 1
            counts[name+"Own"] += int((athlete[7]<52.5) if athlete[1]=="H" else (athlete[7]>52.5))
        # Geometry uses the same snapshot for both teams. Neither outcome nor
        # pass direction, clock of the next action, nor lineup reaches JS.
        f.update(owner=None,b=[])
        batch.append([f,1,["H","A"]])
    counts["views"] = len(batch)
    if len(lineup) != 2 or counts["plain"] != len(batch) + counts["missing"] + counts["actorIssue"]:
        raise ValueError("snapshot accounting")
    return rows, batch, dict(counts)


def stats(key,predict):
    rows, batch, counts = registered(*(load(p) for p in files(key,"stats360")))
    primary = load(OUT/snapshots.TAG/(key+".json"))["summary"]
    if (counts["plain"],counts["views"]) != (primary["plain"],primary.get("assessed",0)+primary.get("noOwner",0)):
        raise ValueError("not the same plain-pass sample")
    data = predict(key, batch)
    for row, pair in zip(rows,data["results"],strict=True):
        for kind, item in zip(("attack","defence"),pair,strict=True):
            row[kind].update(item)
    return dict(rows=rows,counts=counts,choices=data["choices"],limit=data["limit"])


def run(sources, only=None):
    signature = revision()
    t = time.monotonic()
    with engine() as evaluate:
        for source in sources:
            for i,(key,group) in enumerate(games(source).items(),1):
                if only and key not in only:
                    continue
                destination = CACHE / TAG / source / (key+".json")
                digests = [file_hash(p) for p in files(key,source)]
                meta = dict(key=key,source=source,group=group,revision=signature,digests=digests)
                if destination.exists():
                    existing = load(destination)
                    if any(existing[k]!=v for k,v in meta.items()):
                        raise ValueError("changed analysis")
                    continue
                result = (skill if source=="skill" else stats)(key,evaluate)
                save(destination,dict(**meta,**result))
                if i <= 2 or i%10 == 0 or only:
                    print("done",source,i,key,len(result["rows"]),round(time.monotonic()-t,2),flush=True)
    print("complete",sources,round(time.monotonic()-t,2),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--sources",choices=SOURCES,nargs="+",default=SOURCES)
    cli.add_argument("--keys",nargs="+")
    args=cli.parse_args()
    run(args.sources,args.keys)

