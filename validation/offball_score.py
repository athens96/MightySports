"""Compare off-ball options, receiving movement and the third player on common identities."""
from __future__ import annotations

import argparse
from collections import Counter
from itertools import pairwise
import math
import time

import numpy as np

from common import CACHE, HERE, file_hash, guard, load, save
from combinations import variants
from feeds import BASE
from matchers import pair
import options
from score_options import Decisions, rank
import offball_replay as replay
from offball_source import (Positions, TYPES, attack, normalize, position, rawfile, records,
                            require, thirds)

TAG = "offball-score"
FOLDER = CACHE / TAG
LEADS = (0, 4, 8)
WHO = ("run", "other", *TYPES)
STATES = ("noRecentOwner", "beforePossession", "differentOwner", "empty", "available")
LEVELS = ("fast", "label", "geometry", "overlap")


def version():
    return guard(TAG, [HERE / file for file in (
        "OFF_BALL.md", "OFF_BALL_SOURCE.md", "offball_score.py", "offball_source.py", "offball_replay.py",
        "score_combinations.py", "reference.py", "matchers.py", "score_options.py", "options.mjs",
        "desk_batch.py", "playback.py", "feeds.py")])


def signature(meta, edition):
    key = meta["key"]
    return dict(code=edition, app=replay.playback.versions(), script=replay.signature(), key=key,
                input=file_hash(BASE / (key + ".json")), positions=file_hash(BASE / (key + ".npz")),
                labels=file_hash(rawfile(meta)), captures={tag: [
                    file_hash(where / tag / (key + ".json")) for where in (replay.FOLDER, options.TARGET)]
                for tag, _, _ in variants(key)})


def predictions(stamp, tag, hz, direct, frames):
    d = load(options.TARGET / tag / (stamp["key"] + ".json"))
    v = d["version"]
    expected = dict(impl=stamp["app"], adapter=file_hash(HERE / "desk_batch.py"),
                    runner=file_hash(HERE / "options.mjs"), playback=file_hash(HERE / "playback.py"),
                    inputs=stamp["input"], xy=stamp["positions"], radius=replay.playback.contact_radius(hz))
    require(v == expected and (d["key"], d["visible"], d["rate"], d["frames"]) ==
            (stamp["key"], direct, hz, frames), "choice input mismatch")
    require(all(len({a[0] for a in r[-1]}) == len(r[-1]) for r in d["decisions"]), "duplicate receiver")
    return Decisions(d["decisions"])


def count_pick(row, p, lead):
    state, choice = row
    run = p["run"]
    items = choice[-1] if choice else []
    selected = p["other"]
    place = rank(items, selected)
    best = rank(sorted(items, key=lambda r: (r[2], r[0])), selected)
    forward = rank(sorted(items, key=lambda r: (-r[3], r[0])), selected)
    started = bool(run and run["start"] <= p["from"] - lead/10 + 1e-6)
    stamp = bool(run and choice and run["start"] <= choice[1] + 1e-6)
    require(state in STATES and (state == "available") == bool(items) and (not stamp or started),
            "future information in candidate set")
    metrics = dict(n=1, success=int(p["outcome"] == "successful"), candidates=len(items),
                   shown=int(place is not None), first=int(place == 1), three=int((place or 99) <= 3),
                   nearest=int(best == 1), forward=int(forward == 1), moving=int(started), readMoving=int(stamp))
    metrics.update({k: int(state == k) for k in STATES})
    return metrics


def choices(index, attempts):
    out = {}
    for p in attempts:
        kind = p["run"]["kind"] if p["run"] else "other"
        picks = {h: count_pick(index.at(p, h/10), p, h) for h in LEADS}
        at = picks[0]
        for h, m in picks.items():
            common = int(at["available"] and m["available"])
            m.update(both=common, nowFirst=at["first"]*common, thenFirst=m["first"]*common,
                     kept=at["first"]*m["first"], onlyAtRelease=at["first"]*(1-m["first"])*common,
                     onlyEarly=m["first"]*(1-at["first"])*common)
            for group in ([kind, "run"] if p["run"] else [kind]):
                out.setdefault((h, group), Counter()).update(m)
    return [dict(lead=h, group=group, **out[h, group]) for h in LEADS for group in WHO if (h, group) in out]


def source_scan(meta, pos, refs, players):
    shifts = np.arange(-5, 6)
    cases = []
    gap = {}
    for r in refs:
        p = players[r["id"]]
        locations = []
        for when, t in (("pass", r["from"]), ("reception", r["t"])):
            xy = normalize(position(p, "player_targeted_{}_" + when), meta["pitch"], attack(meta, r))
            if xy is not None:
                locations.append(xy)
                cases.append((pos.at(r, t), r["other"], xy))
        if len(locations) == 2:
            gap[r["id"]] = math.dist(*locations)
    i, actor, labels = zip(*cases, strict=True)
    tx = np.array(i)[:, None] + shifts
    ok = (tx >= 0) & (tx < len(pos.t))
    ix = tx.clip(0, len(pos.t) - 1)
    ok &= (pos.half[ix] == pos.half[np.array(i), None])
    ok &= np.abs(pos.t[ix] - pos.t[np.array(i), None] - shifts/10) < 1e-6
    err = np.linalg.norm(pos.xy[ix, np.array(actor)[:, None]] - np.array(labels)[:, None, :], axis=2)
    ok &= np.isfinite(err)
    common = ok.all(axis=1)
    rows = []
    for j, d in enumerate(shifts.tolist()):
        a = err[ok[:, j], j]
        b = err[common, j]
        rows.append(dict(shift=d, total=2*len(refs), marked=len(cases), available=len(a),
                         near=int((a < .02).sum()), median=float(np.median(a)), p95=float(np.quantile(a, .95)),
                         both=len(b), commonNear=int((b < .02).sum()), commonMedian=float(np.median(b))))
    return rows, gap


def evaluate_motion(r, label, e, leg, gap):
    q = label["move"]
    s = q["space"] if q else None
    m = leg["move"] if leg else None
    h = leg["space"] if leg else None
    tight = bool(e and max(abs(r["from"]-e["from"]), abs(r["t"]-e["t"])) <= .100001)
    row = dict(link=bool(e), tight=tight, ledger=bool(leg), valid=bool(leg and leg["valid"]),
               move=bool(m), pressure=bool(h), direct=label["direct"], known=bool(q),
               seenSpace=bool(s), measured=bool(q and m), comparable=bool(s and h),
               gapRef=s["gain"] if s else None, gapApp=h["gain"] if h else None,
               coords=label["coordinates"], providerDelta=None, displacement=None, progress=None,
               origin=None, destination=None, space=None, arrival=None, frozen=None, toProvider=None)
    if q and gap is not None:
        row.update(providerDelta=q["metres"]-gap)
    if q and m:
        row.update(displacement=m["metres"]-q["metres"], progress=m["forward"]-q["forward"],
                   origin=math.dist(m["start"], q["start"]), destination=math.dist(m["end"], q["end"]))
    if gap is not None and m:
        row.update(toProvider=m["metres"]-gap)
    if h and s:
        row.update(space=h["gain"]-s["gain"], arrival=h["gap"]-s["gap"], frozen=h["saved"]-s["saved"])
    return row


def support(windows, ledger, joined):
    chains = {q for c in ledger["chains"] for q in pairwise(c)}
    names = {(q["third"]["first"], q["id"]) for q in ledger["legs"] if q["third"] is not None}
    require(names <= chains, "third player was not adjacent")
    counts = {k: Counter(pred=len(names), ref=0, first=0, last=0, paired=0, shared=0, hit=0,
                         onward=0, followed=0, unknown=0) for k in LEVELS}
    used = set()
    for q in windows:
        first, last = joined.get(q["first"]), joined.get(q["last"])
        pair_id = (first["id"], last["id"]) if first and last else None
        report = pair_id in names
        if report:
            require(pair_id not in used, "duplicate third-player event")
            used.add(pair_id)
        for tag, matches in zip(LEVELS, (True, q["tagged"], q["geometry"], q["tagged"] and q["geometry"]),
                                strict=True):
            if matches:
                counts[tag].update(ref=1, first=int(bool(first)), last=int(bool(last)),
                                   paired=int(bool(pair_id)), shared=int(pair_id in chains), hit=int(report),
                                   onward=int(q["onward"]), followed=int(report and q["onward"]),
                                   unknown=int(not q["known"]))
    return counts


def variant(meta, trial, stamp, refs, attempts, labels, gap, windows):
    key = meta["key"]
    doc, ledger = replay.read(key, *trial, stamp["app"], stamp["script"])
    items = predictions(stamp, *trial, ledger["frames"])
    events = [e for e in doc["events"] if e["type"] == "pass"]
    legs = {q["id"]: q for q in ledger["legs"]}
    joined = {refs[j]["id"]: events[i] for i, j in pair(events, refs, times=("from", "t"))}
    require(len(joined) == len({q["id"] for q in joined.values()}), "nonunique time alignment")
    measures = []
    for r, m in zip(refs, labels, strict=True):
        e = joined.get(r["id"])
        leg = legs.get(e["id"]) if e else None
        v = evaluate_motion(r, m, e, leg, gap.get(r["id"]))
        measures.append(v)
    return dict(rows=measures, options=choices(items, attempts), third=support(windows, ledger, joined),
                totals=dict(pred=len(events), ledger=len(legs), valid=sum(q["valid"] for q in legs.values()),
                            move=sum(bool(q["move"]) for q in legs.values()),
                            pressure=sum(bool(q["space"]) for q in legs.values()),
                            turns=sum(bool(q["third"]) for q in legs.values())))


def score(meta, stamp):
    players, refs, attempts, labels, scope = records(meta)
    pos = Positions(meta)
    moments = [pos.rich(q, players[q["id"]]) for q in refs]
    scan, gap = source_scan(meta, pos, refs, players)
    windows = list(thirds(pos, refs))
    scored = {trial[0]: variant(meta, trial, stamp, refs, attempts, moments, gap, windows)
              for trial in variants(meta["key"])}
    return dict(stamp=stamp, scope=scope, scan=scan, counts=labels, variants=scored)


def read(key, edition):
    data = load(FOLDER / (key + ".json"))
    require(data["stamp"] == signature(load(BASE / (key + ".json")), edition), "offball score drift")
    return data


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("games", nargs="*")
    args = cli.parse_args()
    edition = version()
    t = time.monotonic()
    for key in args.games or replay.keys():
        require(key in replay.keys(), "unexpected game")
        meta = load(BASE / (key + ".json"))
        dest = FOLDER / (key + ".json")
        if not dest.exists():
            save(dest, score(meta, signature(meta, edition)))
        d = read(key, edition)
        print(key, d["scope"]["complete"], d["scope"]["unique"], round(time.monotonic() - t, 1), flush=True)
    require(edition == version(), "code changed")

