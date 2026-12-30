"""Rebuild the StatsBomb 360 release stream and verify it against the judged pitch view."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from functools import lru_cache
import time
import numpy as np
from common import HERE, CACHE, OUT, load, save, guard, file_hash
import layout
import snapshots

TAG = "moment-source"
ROLES = ("attack", "defence")
SECTORS = ("club", "men", "women")
FORMS = ("3412", "3421", "343", "3511", "352", "41212", "4141", "4222", "4231", "4321",
         "433", "4411", "442", "451")


def require(value, name):
    if not value:
        raise ValueError("Moments: " + name)


def version():
    return guard(TAG,[HERE/p for p in ("moment_source.py","MOMENTS.md","layout.py","snapshots.py",
                                        "shape_history.py")])


def files(key):
    return (CACHE / TAG / (key+".json"), CACHE / TAG / (key+".npz"))


def group(label):
    if "Women" in label:
        return "women"
    if label.startswith(("FIFA", "UEFA", "African")):
        return "men"
    return "club"


@lru_cache(None)
def inventory():
    matches = layout.games("stats360")
    result = {}
    ids = defaultdict(set)
    for path in sorted((snapshots.BASE / "matches").glob("*/*.json")):
        for item in load(path):
            key = str(item["match_id"])
            if key not in matches:
                continue
            label = matches[key]
            sector = group(label)
            pair = []
            for role in ("home_team","away_team"):
                team = item[role]
                require(team[role+"_gender"] == ("female" if sector=="women" else "male"), "gender")
                pair.append(team[role+"_id"])
                ids[sector].add(pair[-1])
            require(len(set(pair)) == 2 and key not in result, "overlapping team")
            result[key] = dict(sector=sector, league=label, teams=pair)
    require(Counter(r["sector"] for r in result.values()) == {"men":167,"women":125,"club":133},
            "event sample")
    require(sum(len(v) for v in ids.values()) == len(set.union(*ids.values())) == 156, "team crosses splits")
    return dict(sorted(result.items()))


def stamp(event):
    hour, minute, seconds = event["timestamp"].split(":")
    return (int(hour)*3600+int(minute)*60)*1000+int(round(float(seconds)*1000))


def roles(event):
    lineup = event["tactics"]["lineup"]
    roster = {v["player"]["id"]:v["position"]["id"] for v in lineup}
    require(len(roster)==len(lineup), "repeated player")
    return str(event["tactics"]["formation"]), roster


def transition(before, after):
    common = before.keys() & after.keys()
    moves = {(before[k],after[k]) for k in common if before[k] != after[k]}
    count = sum(before[k] != after[k] for k in common)
    return dict(shared=len(common), moved=count, swap=any((y,x) in moves for x,y in moves),
                departed=len(before)-len(common), arrived=len(after)-len(common))


def features(a):
    """Same order and convention as shape_history.geometry on the visible players."""
    batch, n, _ = a.shape
    require(batch > 0 and 5<=n<=10 and np.isfinite(a).all(), "empty team")
    def pad(x,length):
        return np.pad(x,((0,0),(0,length-x.shape[1])),constant_values=-125)
    result = [np.full((batch,2),n), a.mean(axis=1), np.ptp(a,axis=1), a.std(axis=1),
              a.min(axis=1), a.max(axis=1), np.zeros((batch,3))]
    pair = np.linalg.norm(a[:,:,None,:]-a[:,None,:,:], axis=3)
    k = np.arange(n)
    pair[:,k,k] = np.inf
    result.append(pad(np.sort(pair.min(axis=2),axis=1),10))
    for i in range(2):
        primary, cross = a[:,:,i], a[:,:,1-i]
        rank = np.lexsort((cross,primary),axis=1)
        x = np.take_along_axis(primary,rank,axis=1)
        y = np.take_along_axis(cross,rank,axis=1)
        gaps = np.diff(x,axis=1)
        result.extend([pad(x-x.mean(axis=1,keepdims=True),10),pad(np.abs(y-y.mean(axis=1,keepdims=True)),10),
                       pad(gaps,9),pad(np.abs(np.diff(y,axis=1)),9),pad(np.sort(gaps,axis=1)[:,::-1],9)])
        for cut in (3,4,5):
            for left in (True,False):
                sl = slice(0,cut) if left else slice(-cut,None)
                result.extend([np.ptp(x[:,sl],axis=1)[:,None],np.ptp(y[:,sl],axis=1)[:,None],
                               x[:,sl].std(axis=1)[:,None]])
    return np.round(np.column_stack(result),4).astype("f4")


def to_grid(rows):
    x = np.zeros((len(rows),2,155),dtype="f4")
    groups = defaultdict(list)
    for i,both in enumerate(rows):
        for j,points in enumerate(both):
            if 5<=len(points)<=10:
                groups[len(points)].append((i,j,points))
    for k,parts in groups.items():
        i,j,q = zip(*parts,strict=True)
        xy = np.array(q,dtype=float)
        x[np.array(i),np.array(j),:] = features(xy)
    return x


def filtered(frame, role):
    team = "H" if role == "attack" else "A"
    positions = []
    for _,s,kind,_,_,_,_,x,y in frame["p"]:
        if s == team and kind=="player" and 0<=x<=105 and 0<=y<=68:
            positions.append((x,y) if team=="H" else (105.-x,68.-y))
    return sorted(positions)


def process(key,rev,base):
    meta = inventory()[key]
    paths = layout.files(key,"stats360")
    checked = load(CACHE / layout.TAG / "stats360" / (key+".json"))
    require(checked["key"]==key and checked["group"]==meta["league"] and
            checked["revision"]==base and checked["digests"]==[file_hash(p) for p in paths], "previous audit")
    saved = {r["index"]:r for r in checked["rows"]}
    plays = load(paths[0])
    snapshots_by_id = {s["event_uuid"]:s for s in load(paths[1])}
    lineup = {}
    openers = {}
    sequence, shifts, points = [], [], []
    high = Counter()
    skipped = Counter()
    for i,e in enumerate(plays,1):
        kind, half = e["type"]["name"], e["period"]
        require(e["index"]==i, "event index")
        if half>4:
            if kind=="Tactical Shift":
                skipped["shootoutChanges"] += 1
            continue
        if kind not in ("Starting XI", "Tactical Shift", "Pass"):
            continue
        team = meta["teams"].index(e["team"]["id"])
        raw = stamp(e)
        timing = max(raw, high[half])
        high[half] = timing
        if kind in ("Starting XI","Tactical Shift"):
            form, roster = roles(e)
            if kind=="Starting XI":
                require(team not in lineup,"starting lineup")
                openers[team] = form
                skipped["starts"] += 1
            else:
                old, previous = lineup[team]
                detail = transition(previous,roster)
                shifts.append(dict(id=i, team=team, period=half, ms=timing, raw=raw,
                                  before=old, after=form, **detail))
                skipped["shifts"] += 1
                skipped["changes"] += int(old!=form)
            lineup[team] = form,roster
            continue
        if "type" in e["pass"]:
            continue
        skipped["plain"] += 1
        shot = snapshots_by_id.get(e["id"])
        if not shot:
            skipped["missing"] += 1
            continue
        observation, reason = snapshots.freeze(e, shot)
        if reason:
            skipped["actorIssue"] += 1
            continue
        item = saved[i]
        field, counts, first, truths = [], [], [], []
        for r, side in zip(ROLES,(team,1-team),strict=True):
            prior = item[r]
            locs = filtered(observation,r)
            correct = lineup[side][0]
            require(len(locs)==prior["n"] and correct==prior["label"].replace("-","")
                    and prior["initial"].replace("-","")==openers[side], "role alignment")
            field.append(locs)
            counts.append(len(locs))
            first.append(prior["top"][0].replace("-","") if prior.get("top") else None)
            truths.append(correct)
        skipped["views"] += 1
        sequence.append(dict(id=i, team=team, period=half, ms=timing, raw=raw,
                             counts=counts, app=first, truth=truths))
        points.append(field)
    for k in ("plain","actorIssue","missing","views","changes","shifts","starts","shootoutChanges"):
        require(skipped[k] == checked["counts"].get(k,0), "count disagreement "+k)
    require([r["id"] for r in sequence] == list(saved) and len(openers)==2, "pass order")
    return dict(key=key, stamp=rev, league=meta["league"], sector=meta["sector"], rows=sequence,
                shifts=shifts, initial=[openers[0],openers[1]], counts=dict(skipped)), to_grid(points)


def read(key,rev,grid=False):
    record, data = files(key)
    doc = load(record)
    require(doc["stamp"] == rev and doc["key"] == key and doc["sector"]==inventory()[key]["sector"],
            "stale match")
    if grid:
        require(doc["grid"]==file_hash(data), "matrix bytes")
        with np.load(data,allow_pickle=False) as f:
            x = f["x"]
        require(x.shape==(len(doc["rows"]),2,155) and np.isfinite(x).all(), "bad matrix")
        return doc,x
    return doc


def run(only):
    start = time.monotonic()
    items = inventory()
    if only:
        require(set(only) <= items.keys(),"match selection")
    rev,base = version(),layout.revision()
    totals = Counter()
    for i,k in enumerate(only or items,1):
        record, data = files(k)
        if not record.exists():
            summary,x = process(k,rev,base)
            record.parent.mkdir(parents=True,exist_ok=True)
            tmp = data.with_suffix(".partial.npz")
            np.savez_compressed(tmp,x=x)
            tmp.replace(data)
            save(record,dict(**summary,grid=file_hash(data)))
        doc,_ = read(k,rev,True)
        totals.update(doc["counts"])
        if i%25==0:
            print(i,round(time.monotonic()-start,2),flush=True)
    print(dict(totals),round(time.monotonic()-start,2))


if __name__=="__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--only",nargs="+")
    run(cli.parse_args().only)

