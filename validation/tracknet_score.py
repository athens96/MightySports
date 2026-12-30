"""Independent scoring of source pixels, temporal events and player-to-player links."""
from __future__ import annotations

from collections import Counter
import math
import zipfile

from common import HERE, OUT, guard, load, save
from tracknet_source import ARCHIVE, RATES, canonical, inventory
import tracknet_align as align
import tracknet_arcs as arcs
import tracknet_labels as labels
import tracknet_replay as replay

TAG = "tracknet-score"
STAGES = ("play", "player", "ball", "contact", "around", "cadence", "matched")
TAGS = ("all", "serve", "other", "near", "far", "top", "back", "clear", "faint", "hidden", "outside")
DISTANCES = (4, 8, 16)


def version():
    return guard(TAG, [HERE / f for f in ("tracknet_source.py", "tracknet_align.py", "tracknet_labels.py",
                                           "tracknet_replay.py", "tracknet_arcs.py", "tracknet_score.py",
                                           "matchers.py", "TRACKNET_SCORE.md", "TRACKNET_INPUT.md",
                                           "TRACKNET_LINK.md")])


def sampled(frames):
    by_frame = {round(f["t"]*30): f for f in frames}
    if len(by_frame) != len(frames):
        raise ValueError("duplicate frame")
    return by_frame


def ball_distance(f, ref):
    b = f and f["ball"]
    if not b or not ref.xy:
        return math.inf
    return math.hypot(b["u"]*1280-ref.xy[0], b["v"]*720-ref.xy[1])


def ball_metrics(doc, marks):
    p = sampled(doc["frames"])
    counts = Counter(frames=len(marks), fullVisible=sum(r.vc in (1, 2) for r in marks),
                     sampled=len(p))
    for (t, f), raw in zip(p.items(), doc["candidates"], strict=True):
        ref = marks[t]
        b = f["ball"]
        called = bool(b)
        dist = ball_distance(f, ref)
        tag = ("outside", "clear", "faint", "hidden")[ref.vc]
        counts[tag] += 1
        counts[tag+"Calls"] += int(called)
        counts[tag+"Hits"] += int(dist <= 8)
        counts["calls"] += int(called)
        counts["active"] += int(f["status"] == "play")
        counts["unmapped"] += int(f["status"] == "unmapped")
        counts["two"] += int(all(any(q.get("x") is not None and (q["x"] < 11.885) == side
                                      and q["side"] != "?" for q in f["players"]) for side in (True, False)))
        if ref.vc == 3:
            continue
        counts["pred"] += int(called)
        counts["ref"] += int(ref.vc in (1, 2))
        for v in DISTANCES:
            counts["px"+str(v)] += int(dist <= v)
        chosen = dist <= 8
        raw_match = bool(ref.xy and any(math.dist((x, y), ref.xy) <= 8 for x, y, _ in (raw or [])))
        counts["proposal"] += int(raw_match)
        counts["lost"] += int(raw_match and not chosen)
        counts["gained"] += int(not raw_match and chosen)
        if called:
            src = "motion" if b["source"] == "motion" else "network"
            counts[src] += 1
            counts[src+"Hits"] += int(chosen)
            counts[src+"Gains"] += int(chosen and not raw_match)
    assert counts["px8"] == counts["clearHits"]+counts["faintHits"]
    assert counts["px8"] == counts["proposal"]-counts["lost"]+counts["gained"]
    assert counts["motion"] + counts["network"] == counts["pred"]
    assert counts["ref"] + counts["outside"] + counts["hidden"] == len(p)
    return counts


def match_calls(calls, records, kind):
    refs = [e for e in records if e.kind == kind]
    other = [e for e in records if e.kind != kind]
    times = [q["frame"] for q in calls]
    exact, tight, standard = (labels.match(times, refs, d) for d in (0, 3, 6))
    remainder = [t for i, t in enumerate(times) if i not in standard.values()]
    opposite = labels.match(remainder, other)
    counts = dict(ref=len(refs), pred=len(calls), tp=len(standard), exact=len(exact),
                  tight=len(tight), opposite=len(opposite))
    pairs = []
    for j, i in standard.items():
        t = times[i]
        wait = calls[i]["known"]-t
        assert wait >= 0
        e = refs[j]
        pairs.append(dict(ref=j, call=i, delay=wait, error=t-min(max(t, e.start), e.end)))
    assert len(exact) <= len(tight) <= len(standard)
    return counts, pairs


def count_arcs(estimate, series, records):
    if estimate["source"] != canonical(series) or estimate["n"] != len(series):
        raise ValueError("trajectory input differs")
    out = {}
    votes = estimate["votes"]
    for key, threshold in arcs.THRESHOLDS.items():
        calls = arcs.model.classify(votes, threshold)
        for k in ("H", "B"):
            nums, pairs = match_calls([q for q in calls if q["label"] == k], records, k)
            origins = [e for e in records if e.kind == k]
            possible = len(labels.match([v["frame"] for v in votes], origins))
            assert possible >= nums["tp"]
            out[key+"-"+k] = dict(metrics=nums, possible=possible, pairs=pairs)
    return dict(n=len(series), visible=estimate["visible"], tested=len(votes), scores=out)


def in_game(f):
    return f["status"] == "play"


def player(p):
    return p["x"] is not None and p["y"] is not None and p["side"] != "?"


def located(f):
    b = f["ball"]
    return b and b["q"] >= .1 and b.get("w") and b["x"] is not None and b["y"] is not None


def depth(frames, j):
    f = frames[j]
    if not in_game(f):
        return 0
    ids = {p["id"] for p in f["players"] if player(p)}
    if not ids:
        return 1
    if not located(f):
        return 2
    q = f["contact"]
    if not q or q["id"] not in ids or q["q"] < .4:
        return 3

    def wing(step, duration):
        last, n = f["t"], 0
        continuous = True
        for i in range(j+step, len(frames) if step > 0 else -1, step):
            g = frames[i]
            if not in_game(g) or f["scene"] != g["scene"] or abs(g["t"]-f["t"]) > duration+1e-7:
                break
            if located(g):
                n += 1
                continuous &= abs(g["t"]-last) <= .145 + 1e-7
                last = g["t"]
                if n == 2:
                    return 2 if continuous else 1
        return 0

    return 4 + min(wing(-1, .37), wing(1, .34))


def raw_calls(doc):
    by = sampled(doc["frames"])
    out = []
    for e in doc["events"]:
        if e["kind"] not in ("serve", "stroke"):
            continue
        t = round(e["t"]*30)
        p = next(p for p in by[t]["players"] if p["id"] == e["id"])
        assert player(p)
        out.append(dict(frame=t, known=round(e["known"]*30), side="near" if p["x"] < 11.885 else "far",
                        who=e["id"], position=[p["x"], p["y"]]))
    return out


def tags(e, marks, aux):
    yield "all"
    visible = {m.vc for m in marks[e.start:e.end+1]}
    yield next(k for v, k in ((1, "clear"), (2, "faint"), (3, "hidden"), (0, "outside")) if v in visible)
    if aux:
        yield "serve" if aux["serving"] else "other"
        if aux["pose"]:
            yield aux["pose"]["side"]
        if aux["spin"]:
            yield "top" if aux["spin"] == 1 else "back"


def pathway(doc, events, marks, data):
    frames = doc["frames"]
    by = sampled(frames)
    calls = raw_calls(doc)
    nums, pairs = match_calls(calls, events, "H")
    assigned = {p["ref"]: calls[p["call"]] for p in pairs}
    steps = {k: Counter() for k in TAGS}
    refs = [e for e in events if e.kind == "H"]
    for j, e in enumerate(refs):
        near = [i for i, t in enumerate(by) if e.distance(t) <= 6]
        level = max((depth(frames, i) for i in near), default=0)
        did = j in assigned
        call = assigned.get(j)
        if did and level != 6:
            raise ValueError(("missing camera prerequisite", j, level))
        on = any(ball_distance(by.get(t), marks[t]) <= 8 and marks[t].vc in (1, 2)
                 for t in range(e.start, e.end+1))
        aux = data.get(j)
        pose = aux and aux["pose"]
        for group in tags(e, marks, aux):
            row = steps[group]
            row["ref"] += 1
            row.update(STAGES[:level+int(did)])
            row["on"] += int(on)
            row["onMatched"] += int(on and did)
            row["pose"] += int(bool(pose))
            row["poseMatched"] += int(bool(pose and did))
            row["side"] += int(bool(pose and did and pose["side"] == call["side"]))
    assert nums["tp"] == steps["all"]["matched"]
    shapes = routes(doc["events"], refs, data, assigned)
    return dict(metrics=nums, pairs=pairs, stages=steps, routes=shapes)


def direction(a, b):
    if abs(b-a) > 2.5 and (a-5.485)*(b-5.485) < -.65:
        return "cross"
    if abs(b-a) <= 2.2 and abs(a-5.485) > 1.2 and abs(b-5.485) > .9:
        return "line"
    return "middle"


def routes(actions, refs, data, assigned):
    possible = {}
    for j in range(len(refs)-1):
        a, b = data.get(j), data.get(j+1)
        if not a or not b or a["serving"] or b["serving"]:
            continue
        h, r = a["pose"], b["pose"]
        if h and r and h["side"] != r["side"]:
            possible[j] = direction(h["y"], r["y"])
    nums = Counter(ref=max(len(refs)-1, 0), dirRef=len(possible),
                   endpoints=sum(i in assigned and i+1 in assigned for i in range(len(refs)-1)),
                   dirEnds=sum(i in assigned and i+1 in assigned for i in possible))
    for v in possible.values():
        nums[v+"Ref"] += 1
    linked = {(q["frame"], q["who"]): i for i, q in assigned.items()}
    used = set()
    for e in actions:
        x = e.get("exchange")
        if not x:
            continue
        a, b = (linked.get((round(x[k]*30), x[id_key])) for k, id_key in (("sent","from"), ("received","to")))
        ok = a is not None and b == a+1
        nums["pairs"] += 1
        nums["adjacent"] += int(ok)
        nums["usable"] += int(x["usable"])
        if not ok:
            continue
        if a in used:
            raise ValueError("duplicate exchange")
        used.add(a)
        same_dir = direction(assigned[a]["position"][1], assigned[b]["position"][1])
        if x["kind"] != same_dir:
            raise ValueError("direction definition diverged")
        nums["kept"] += int(x["usable"])
        if a not in possible:
            continue
        nums["dirLinked"] += 1
        if not x["usable"]:
            continue
        key = possible[a]
        nums["dirShown"] += 1
        nums["dirAgree"] += int(x["kind"] == key)
        nums[key+"Shown"] += 1
        nums[key+"Agree"] += int(x["kind"] == key)
        nums[key+"_"+x["kind"]] += 1
    assert nums["dirAgree"] <= nums["dirShown"] <= nums["dirLinked"] <= nums["dirEnds"] <= nums["dirRef"]
    assert nums["kept"] <= nums["adjacent"] <= nums["endpoints"] <= nums["ref"]
    return nums


def score_one(key, row, marks, links, predictions, estimates):
    records = labels.events(marks)
    all_modes, all_arcs = {}, {}
    for mode, doc in predictions.items():
        out = pathway(doc, records, marks, links)
        all_modes[mode] = dict(**out, ball=ball_metrics(doc, marks))
    for source, vote in estimates.items():
        series = arcs.provider(marks) if source == "reference" else arcs.detected(predictions[source])
        all_arcs[source] = count_arcs(vote, series, records)
    return dict(key=key, game=row["game"], clip=row["clip"], ace=row["ace"] is not None,
                marks=labels.stats(marks), modes=all_modes, arcs=all_arcs)


def manifest():
    return dict(impl=version(), align=align.version(), replay=replay.revision(),
                labels=labels.revision(), arcs=arcs.version())


def run():
    table = inventory()
    labels_pack = load(OUT / labels.TAG / "summary.json")
    matched = align.result()
    votes = {s: arcs.estimates(s) for s in arcs.INPUTS}
    data = {}
    meta = manifest()
    assert labels_pack["impl"] == meta["labels"]
    with zipfile.ZipFile(ARCHIVE) as z:
        for key, row in table.items():
            preds = {q: replay.cached(key, row, q, meta["replay"]) for q in RATES}
            ace = matched["clips"].get(key, {}).get("links", [])
            marks = labels.read(z, row)
            item = score_one(key, row, marks, {r["ref"]:r for r in ace}, preds,
                             {s: r[key] for s,r in votes.items()})
            if item["marks"] != labels_pack["clips"][key]:
                raise ValueError("labels differ")
            data[key] = item
    save(OUT / TAG / "scores.json", dict(meta=meta, data=data))
    print(len(data), sum(x["marks"]["frames"] for x in data.values()), flush=True)


def results():
    report = load(OUT / TAG / "scores.json")
    if report["meta"] != manifest() or list(report["data"]) != list(inventory(False)):
        raise ValueError("incomplete or stale TrackNet run")
    return list(report["data"].values())


if __name__ == "__main__":
    run()
