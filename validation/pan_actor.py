"""Location-consistency check using actions withheld at the timestamp level."""
from __future__ import annotations

from collections import Counter, defaultdict
import numpy as np

import pan_links as link
import pan_nodes as nodes
from pan_nodes import require

SHIFTS = (-1, 0, 1)


def assign(rows, frames, xy):
    """Learn a partial one-to-one mapping using non-held actions only."""
    require(len(rows) == len(frames) and all(not q["hide"] and not q["test"] for q in rows),
            "held action leaked into actor mapping")
    grouped = defaultdict(list)
    for row, t in zip(rows, frames, strict=True):
        require(0 <= t < len(xy), "time outside excerpt")
        grouped[row["actor"]].append(np.linalg.norm(xy[t] - row["point"], axis=1))
    bids = defaultdict(list)
    qualified = 0
    for person, items in grouped.items():
        if len(items) < 2:
            continue
        qualified += 1
        d = np.asarray(items, float)
        scores = np.exp(-d**2 / 18).mean(axis=0)
        best, second = np.argsort(-scores, kind="stable")[:2]
        if (scores[best] >= .40 and scores[best] - scores[second] >= .10 and
                np.count_nonzero(d[:, best] <= 3) >= 2):
            bids[int(best)].append(person)
    pairs = {ids[0]: code for code, ids in bids.items() if len(ids) == 1}
    counts = dict(seen=len(grouped), repeated=qualified, proposed=sum(map(len, bids.values())),
                  collision=sum(len(v) for v in bids.values() if len(v) > 1), placed=len(pairs))
    require(counts["proposed"] == counts["placed"]+counts["collision"] and
            len(pairs) == len(set(pairs.values())), "actor competition")
    return pairs, counts


def selection(meta, aligned, people):
    key = meta["seq"]
    best = aligned["best"]
    half = best["half"]
    raw = nodes.read_nodes(key)
    status, rows = nodes.sync(raw, nodes.action_table(key), half)
    require(status["ok"] and len(people) == meta["n"], "alignment not available")
    times, _ = link.frames(rows)
    native = times - best["second"] * 25
    active, indices, held = [], [], []
    for q, ix in zip(rows, native, strict=True):
        if not 0 <= ix < meta["n"]:
            continue
        if not q["hide"]:
            active.append(q)
            indices.append(int(ix))
        if q["test"]:
            held.append(dict(q, frame=int(ix)))
    require(len(active) == best["samples"] and len(held) == aligned["checked"]["n"] and
            not ({q["ms"] for q in held} & {q["ms"] for q in active}), "different hidden timestamps")
    ids, counts = assign(active, indices, people)
    lookup = {q["index"]: i for i, q in enumerate(held)}
    require(len(held) == len(lookup), "duplicate actor row")
    _, paired = nodes.link_receivers(raw)
    edges = [(lookup[a["index"]], lookup[b["index"]]) for a, b in paired if
             a["index"] in lookup and b["index"] in lookup]
    require(len(edges) == aligned["passes"]["both"], "loss of complete pass")
    for row in held:
        row["lane"] = ids.get(row["actor"])
    return held, edges, counts


def stages(rows, edges, names):
    metrics = {k: sum(bool(q[k]) for q in rows) for k in names}
    pairs = {k: sum(bool(rows[i][k] and rows[j][k]) for i, j in edges) for k in names}
    return dict(n=len(rows), passes=len(edges), rows=metrics, pairs=pairs)


def evidence(rows, edges, xy):
    results = []
    baseline = Counter(cases=0, near=0)
    shifted = {q: Counter(n=0, before=0, after=0) for q in SHIFTS}
    for row in rows:
        t, lane = row["frame"], row["lane"]
        require(0 <= t < len(xy), "prediction before or after clip")
        distance = np.linalg.norm(xy[t] - row["point"], axis=1)
        located = distance.min() <= 3
        close = lane is not None and distance[lane] <= 3
        strict = close and np.argmin(distance) == lane
        results.append(dict(any=located, known=lane is not None, near=close, closest=strict))
        if lane is None:
            continue
        other = np.delete(distance, lane)
        baseline.update(cases=len(other), near=int(np.sum(other <= 3)))
        for q in SHIFTS:
            moved = t + q*25
            if 0 <= moved < len(xy):
                test = np.linalg.norm(xy[moved, lane] - row["point"])
                shifted[q].update(n=1, before=int(close), after=int(test <= 3))
    s = stages(results, edges, ("any", "known", "near", "closest"))
    marks = s["rows"]
    require(baseline["cases"] == marks["known"]*(xy.shape[1]-1) and
            shifted[0]["n"] == marks["known"] and
            shifted[0]["before"] == shifted[0]["after"] == marks["near"], "invalid controls")
    return dict(**s, distinct=len({q["frame"] for q in rows}), sameTimes=len({q["ms"] for q in rows}),
                actors=len({q["actor"] for q in rows}), alternative=baseline,
                controls=[dict(delta=k, **v) for k, v in shifted.items()])


def assess(meta, aligned):
    if not aligned or not aligned["clear"]:
        return None
    people, _ = link.coordinates(meta)
    held, edges, counts = selection(meta, aligned, people)
    result = evidence(held, edges, people)
    require(result["rows"]["any"] == aligned["checked"]["withinThree"] and
            result["pairs"]["any"] == aligned["passes"]["near"], "changed candidate window")
    return dict(learn=counts, **result)

