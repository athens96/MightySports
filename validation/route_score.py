"""One-to-one, player-specific scoring of tactics desk explanations."""
from __future__ import annotations

import argparse
from collections import defaultdict
import math
import time

from common import HERE, OUT, file_hash, guard, load, rates, save
from feeds import BASE, SKILL
from matchers import grouped, pair, rate
import route_trace as t
import route_tags as labels

TAG = "tactic-links"
LEVELS = t.c.RANKS
SETS = ("primary", "alternate")


def version():
    return guard(TAG, [HERE / f for f in ("ROUTES.md", "route_tags.py", "route_trace.py", "route_score.py",
                                         "reference.py", "score_combinations.py", "matchers.py", "feeds.py")])


def path(key, arm):
    return OUT / TAG / arm / (key + ".json")


def signature(key, arm, rev):
    return dict(engine=rev, trace=file_hash(t.path(key, arm)), events=file_hash(t.b.target(key, arm)),
                source=file_hash(SKILL / (key + "_dynamic_events.csv")), meta=file_hash(BASE / (key + ".json")))


def fold(evidence, rank, step):
    """A single route can occupy many ticks or recur after a gap. Count its first claim."""
    calls = defaultdict(list)
    seen = set()
    prev = {}
    for scene, tick, side, kind, level, chain, *press in evidence:
        if level < rank:
            continue
        if kind in t.PASS:
            key = (kind, *chain)
            if key not in seen:
                calls[kind].append(dict(scene=scene, side=side, t=tick, chain=tuple(chain)))
                seen.add(key)
        else:
            carrier, defenders = press
            key = scene, side, kind
            if prev.get(key) != (tick-step, carrier):
                calls[kind].append(dict(scene=scene, side=side, t=tick, carrier=carrier, tracks=defenders))
            prev[key] = tick, carrier
    return calls


def summarize_pass(calls, refs, missing, linked, ends):
    if missing & refs:
        raise ValueError("missing marked as positive")
    captured = sum(all(p in ends for p in seq) for seq in refs)
    linked_refs = []
    lag = []
    used = 0
    unknown = 0
    for q in calls:
        if not all(p in linked for p in q["chain"]):
            continue
        used += 1
        seq = tuple(linked[p] for p in q["chain"])
        if seq in missing:
            unknown += 1
        if seq in refs:
            linked_refs.append(seq)
            lag.append(q["t"] - ends[seq[-1]])
    n = len(linked_refs)
    if not (len(set(linked_refs)) == n <= captured <= len(refs) and n + unknown <= used <= len(calls)):
        raise ValueError("pass counts are not nested")
    hits = set(linked_refs)
    return dict(**rates(n, len(calls), len(refs)), evidence=captured, linked=used, missing=unknown,
                unscored=len(missing), lag=lag, found=[i for i, r in enumerate(sorted(refs)) if r in hits])


def pressure_links(calls, refs, minimum=1, pad=0):
    def cost(c, r):
        diff = {}
        for a, z, track in r["actions"]:
            if track in c["tracks"]:
                delta = max(a-c["t"], c["t"]-z, 0)
                if delta <= pad:
                    diff[track] = min(diff.get(track, math.inf), delta)
        if len(diff) < minimum:
            return math.inf
        return sorted(diff.values())[minimum-1] + .001 / len(diff)
    return grouped(calls, refs, ("scene", "side", "carrier"), cost)


def simultaneous(actions):
    return any(i != j and a <= d and c <= b for a, b, i in actions for c, d, j in actions)


def summarize_press(calls, refs):
    exact = pressure_links(calls, refs)
    strict = pressure_links(calls, refs, minimum=2)
    near = pressure_links(calls, refs, pad=3)
    if not len(strict) <= len(exact) <= len(near):
        raise ValueError("impossible pressure rates")
    double = sum(simultaneous(r["actions"]) for r in refs)
    if len(strict) > double:
        raise ValueError("cannot have more paired pressure than simultaneous reference")
    return dict(**rate(calls, refs, exact), two=len(strict), double=double, nearby=len(near),
                found=sorted(j for _, j in exact))


def compare_passes(events, refs):
    rows = [e for e in events if e["type"] == "pass"]
    pairs = pair(rows, refs, times=("from", "t"))
    links = {rows[i]["id"]: refs[j]["id"] for i, j in pairs}
    ends = {refs[j]["id"]: round(refs[j]["t"] * 10) for _, j in pairs}
    if len(links) != len(ends) or len(links) != len(pairs):
        raise ValueError("ambiguous event id")
    return links, ends, rate(rows, refs, pairs)


def analyze(key, arm, revisions, ref):
    revision, trace, engine = revisions
    tag = signature(key, arm, revision)
    if tag["source"] != ref["hash"]:
        raise ValueError("different reference source")
    data = t.read(key, arm, trace)
    logs = t.b.read(key, arm, engine)
    visible, hz = t.b.trial(arm)
    if data["frames"] != len(logs["rows"]):
        raise ValueError("different replay")
    links, ends, passed = compare_passes(logs["events"], ref["seq"])
    stats = {}
    for level, name in enumerate(LEVELS):
        calls = fold(data["evidence"], level, 10 // hz)
        stats[name] = {}
        for variant in SETS:
            wanted = ref[variant]
            missing = ref["missing"][variant]
            items = {k: summarize_pass(calls[k], wanted[k], missing[k], links, ends) for k in t.PASS}
            items.update({k: summarize_press(calls[k], wanted[k]) for k in t.PRESS})
            stats[name][variant] = items
    return dict(key=key, arm=arm, version=tag, labels=ref["counts"], stats=stats, passes=passed, visible=visible,
                hz=hz, samples=len(data["evidence"]), instants=data["times"], frames=data["frames"])


def read(key, arm, rev):
    data = load(path(key, arm))
    if data["version"] != signature(key, arm, rev) or data["key"] != key or data["arm"] != arm:
        raise ValueError("different signal reference")
    return data


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--arm", action="append", choices=t.b.ARMS)
    args = parser.parse_args()
    start = time.monotonic()
    revisions = version(), t.version(), t.b.version()
    for key in t.b.keys():
        ref = labels.tags(load(BASE / (key + ".json")))
        for arm in args.arm or t.b.ARMS:
            target = path(key, arm)
            if not target.exists():
                save(target, analyze(key, arm, revisions, ref))
            data = read(key, arm, revisions[0])
            print(key, arm, data["samples"], data["passes"]["tp"], round(time.monotonic()-start, 2), flush=True)
    if revisions != (version(), t.version(), t.b.version()):
        raise ValueError("engine changed")


if __name__ == "__main__":
    main()

