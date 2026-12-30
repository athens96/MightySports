"""Score the production ranker and keep the supplementary experiments distinct."""
from __future__ import annotations

import itertools
import json
from collections import Counter, defaultdict
from functools import lru_cache
import numpy as np

from common import HERE, CACHE, OUT, load, save, guard
import role_frame as app
from role_source import require, tables, sample, expand, SAMPLE
from role_peers import PROXY, proxy, plurality, predict, omit, reference

TAG = "formation-results"
BASE = CACHE / app.TAG
SENSOR_ARMS = ("vote", "last1", "last3", "peer1", "peer3", "common")
SUMMARY_ARMS = ("app", "peer", "common", "published")
ROLES = ("app", "given", "peer", "published")
TICK = ("n", "ranked", "top", "three", "clear", "clearTop", "clearThree", "close", "weak",
        "multiple", "accepted", "only", "wrongAccepted", "acceptedCount", "wrongCount", "mirror")


def revision():
    return guard(TAG, [HERE / f for f in ("role_score.py", "role_peers.py", "ROLES.md")])


def counters(keys):
    return Counter({k: 0 for k in keys})


def total(counts):
    result = Counter()
    for r in counts:
        result.update(r)
    return dict(result)


def tick(formation, reading):
    c = counters(TICK)
    c["n"] = 1
    if reading:
        first = int(reading["top"][0] == formation)
        three = int(formation in reading["top"])
        clear = int(not reading["weak"] and not reading["close"])
        c.update(ranked=1, top=first, three=three, clear=clear, clearTop=clear * first,
                 clearThree=clear * three, close=int(reading["close"]), weak=int(reading["weak"]),
                 mirror=int(reading.get("mirror", False)))
        if "accepted" in reading:
            met = reading["accepted"]
            wrong = sum(code != formation for code in met)
            c.update(multiple=int(len(met) >= 2), accepted=int(formation in met), only=int(met == [formation]),
                     wrongAccepted=int(wrong > 0), acceptedCount=len(met), wrongCount=wrong)
    return c


def athlete(target, guessed):
    require(all(k and v for k, v in guessed.items()), "empty guessed role")
    both = len(target.keys() & guessed.keys())
    correct = sum(guessed.get(i) == v for i, v in target.items())
    return dict(ref=len(target), calls=len(guessed), paired=both, hit=correct)


def name(reading):
    return reading["top"][0] if reading else None


def scores(gold, result):
    return dict(n=len(gold), called=sum(v is not None for v in result),
                correct=sum(x == y for x, y in zip(gold, result, strict=True)))


def changes(positions):
    return [(m, a, b) for m, (a, b) in enumerate(zip(positions, positions[1:]), 1)
            if a and b and a != b]


def align(reference, calls, margin, exact):
    # Match ordered boundaries one to one. Prefer smallest absolute distance at equal count.
    @lru_cache(None)
    def best(i, j):
        if i == len(reference) or j == len(calls):
            return 0, 0
        x, y = reference[i], calls[j]
        options = [best(i+1, j), best(i, j+1)]
        delta = abs(x[0] - y[0])
        if delta <= margin and (not exact or x[1:] == y[1:]):
            n, distance = best(i+1, j+1)
            options.append((n+1, distance-delta))
        return max(options)
    return best(0, 0)[0]


def timeline(parts):
    actual = [q["formation"] for q in parts]
    result = {}
    for key in SENSOR_ARMS:
        values = [q["estimates"][key] for q in parts]
        records = []
        for _, half in itertools.groupby(parts, lambda q: q["half"]):
            rows = list(half)
            require(all(a["minute"]+1 == b["minute"] for a, b in zip(rows, rows[1:])), "missing minute")
            gold = changes([q["formation"] for q in rows])
            calls = changes([q["estimates"][key] for q in rows])
            records.append(dict(ref=len(gold), calls=len(calls),
                                whenExact=align(gold, calls, 0, False), whenNear=align(gold, calls, 1, False),
                                namedExact=align(gold, calls, 0, True), namedNear=align(gold, calls, 1, True)))
        result[key] = {**scores(actual, values), **total(records)}
        if key in parts[0]["roles"]:
            result[key]["positions"] = total(q["roles"][key] for q in parts)
        if key in ("last1", "last3"):
            result[key]["plans"] = total(q["plans"][key] for q in parts)
    return result


def summarize_sensor(parts):
    return dict(known=total(q["known"] for q in parts), unknown=total(q["unknown"] for q in parts),
                coverage=total(q["coverage"] for q in parts), minutes=timeline(parts))


def sensor(truth, folds, code):
    results = []
    hist = defaultdict(Counter)
    for run in sample():
        for end in range(600, run.n+1, 600):
            minute = (run.start + end) // 600 - 1
            key = run.half, minute
            item = load(app.raw_path(*key))
            require(item["signature"] == dict(sha=code, key=f"{key[0]}-{key[1]:02}", match=SAMPLE),
                    "wrong sensor minute")
            label = truth[(SAMPLE, *key)]
            fold = folds[label.club]
            require(set(run.shirts) == set(label.roles), "expert and playing roster differ")
            readings = item["frames"]
            require(len(readings) == 600, "missing tenths")
            raw = run.points[end-600:end]
            present = np.isfinite(raw).all(axis=2)
            inside = ((raw >= 0) & (raw <= [105, 68])).all(axis=2)
            full = int(present.all(axis=1).sum())
            valid = int(inside.all(axis=1).sum())
            coverage = dict(n=600, full=full, valid=valid, missed=int((~present).sum()),
                            outside=int((present & ~inside).sum()))
            counts = {}
            for condition in ("known", "unknown"):
                counts[condition] = total(tick(label.formation, r[condition]) for r in readings)
            require(counts["known"]["ranked"] == counts["unknown"]["ranked"] <= valid, "sensor support")
            first = [name(r["known"]) for r in readings if r["known"]]
            hist[label.formation].update(first)
            estimates = dict(vote=plurality(first) if len(first) >= 300 else None, common=fold.common)
            support = {}
            plans = {}
            roles = {}
            for w in app.WINDOWS:
                raw_mean, n = app.mean(run, end, w)
                saved = item["average"][str(w)]
                require(saved["support"] == n, "different averaging support")
                app.reconcile(raw_mean, saved["reading"], True)
                reading = saved["reading"]["known"]
                coords = {i: (x, y) for i, x, y in raw_mean[1]}
                candidate, assigned, voters = predict(fold, coords, reading)
                require(fold.club not in voters, "testing on a training team")
                a, p = "last" + str(w), "peer" + str(w)
                support[a] = n
                estimates[a], estimates[p] = name(reading), candidate
                plans[a] = tick(label.formation, reading)
                roles[a] = athlete(label.roles, proxy(reading, estimates[a]))
                roles[p] = athlete(label.roles, assigned)
            results.append(dict(half=run.half, minute=minute+1, stage=label.index, formation=label.formation,
                                coverage=coverage, estimates=estimates, roles=roles, support=support,
                                plans=plans, **counts))
    require(len(results) == 94, "unmatched sensor minutes")
    phases = []
    for i, group in itertools.groupby(results, lambda r: r["stage"]):
        rows = list(group)
        phases.append(dict(index=i, half=rows[0]["half"], first=rows[0]["minute"], last=rows[-1]["minute"],
                           formation=rows[0]["formation"], **summarize_sensor(rows)))
    return dict(**summarize_sensor(results), periods=phases, trail=results, histogram=hist)


def group_result(rows, include_histogram=False):
    out = dict(matches=len({r["activity"] for r in rows}), teams=len({r["club"] for r in rows}),
               periods=len({r["section"] for r in rows}), n=len(rows),
               known=total(r["known"] for r in rows), unknown=total(r["unknown"] for r in rows),
               arms={k: scores([r["formation"] for r in rows], [r["pred"][k] for r in rows])
                     for k in SUMMARY_ARMS}, roles={k: total(r["roles"][k] for r in rows) for k in ROLES})
    if include_histogram:
        out["histogram"] = {k: dict(Counter(r["pred"][k] or "-" for r in rows)) for k in ("app", "peer")}
    return out


def delta(groups, a, b):
    rng = np.random.default_rng(17985)
    pair = np.array([[q["arms"][a]["correct"]-q["arms"][b]["correct"], q["n"]] for q in groups])
    trials = pair[rng.integers(0, len(groups), size=(10000, len(groups)))].sum(axis=1)
    lo, hi = np.quantile(trials[:, 0]/trials[:, 1], [.025, .975])
    return dict(lead=a, other=b, change=round(float(pair[:, 0].sum()/pair[:, 1].sum()), 6),
                low=round(float(lo), 6), high=round(float(hi), 6), wins=int((pair[:, 0] > 0).sum()),
                ties=int((pair[:, 0] == 0).sum()), losses=int((pair[:, 0] < 0).sum()))


def summary(truth, periods, folds, readings):
    # Enforce a direct key join rather than zipping sorted labels and source estimates.
    records = []
    counts = []
    top = {}
    for row in periods:
        fold = folds[row.club]
        obs = readings[row.key]
        reading = obs["known"]
        candidate, assigned, voters = predict(fold, row.points, reading)
        require(row.club not in voters and (not voters or len(set(voters)) == 3), "team leakage")
        seats = proxy(reading, name(reading))
        for key in row.minutes():
            target = truth[key]
            role_guess = dict(app=seats, given=proxy(reading, target.formation),
                              peer=assigned, published=row.roles)
            rec = dict(formation=target.formation, activity=row.activity, club=row.club, section=row.key,
                       known=tick(target.formation, reading), unknown=tick(target.formation, obs["unknown"]),
                       pred=dict(app=name(reading), peer=candidate, common=fold.common, published=row.formation),
                       ten=len(row.points) == 10, listed=target.formation in app.CHOICES,
                       roles={k: athlete(target.roles, value) for k, value in role_guess.items()})
            records.append(rec)
            for method, guess in role_guess.items():
                for pid, role in target.roles.items():
                    top.setdefault((method, role), Counter()).update(
                        n=1, paired=int(pid in guess), hit=int(guess.get(pid) == role))
    overall = group_result(records)
    subsets = dict(all=overall)
    for name_, condition in [
            ("listed", lambda x: x["listed"]), ("ten", lambda x: x["ten"]),
            ("both", lambda x: x["listed"] and x["ten"]),
            ("other", lambda x: x["activity"] != SAMPLE), ("sensor", lambda x: x["activity"] == SAMPLE)]:
        subsets[name_] = group_result([x for x in records if condition(x)])
    forms = {f: group_result([x for x in records if x["formation"] == f], True)
             for f in sorted({r["formation"] for r in records})}
    for j, key in enumerate(sorted(folds)):
        rows = [r for r in records if r["club"] == key]
        fold = folds[key]
        counts.append(dict(team=j+1, sources=len(fold.records), common=fold.common,
                           trainClubs=len({q.club for q in fold.records}), **group_result(rows)))
    differences = [delta(counts, a, b) for a, b in
                   (("app", "common"), ("peer", "common"), ("peer", "app"))]
    role_detail = {k: {r: val for (m, r), val in sorted(top.items()) if m == k} for k in ROLES}
    return dict(groups=subsets, formations=forms, teams=counts, delta=differences, detail=role_detail)


def validate(data):
    sensor_rows = data["sensor"]
    b = data["summary"]
    all_ = b["groups"]["all"]
    require((all_["matches"], all_["n"], all_["teams"], all_["periods"]) == (28, 2680, 18, 152), "summary scope")
    require(all_["arms"]["published"]["correct"] == 1941, "paper formation control")
    p = all_["roles"]["published"]
    require((p["hit"], p["calls"], p["paired"], p["ref"]) == (23051, 26652, 26605, 26753), "paper role control")
    require(len(b["teams"]) == 18 and sum(t["n"] for t in b["teams"]) == 2680, "club split")
    require(sum(t["n"] for t in b["formations"].values()) == 2680, "classes")
    require(len(sensor_rows["periods"]) == 5 and sensor_rows["coverage"]["n"] == 56400 and
            sensor_rows["coverage"]["missed"] == 430 and sensor_rows["minutes"]["vote"]["ref"] == 2,
            "sensor coverage")
    for layer in [all_, *b["groups"].values(), *b["teams"], *b["formations"].values()]:
        require(layer["known"]["top"] == layer["arms"]["app"]["correct"] and
                layer["known"]["ranked"] == layer["arms"]["app"]["called"] and
                layer["arms"]["common"]["called"] == layer["n"], "team count")
    for layer in [all_, sensor_rows, *sensor_rows["periods"]]:
        c = layer["known"]
        require(c["only"] <= c["accepted"] <= c["ranked"] and c["clearTop"] <= c["top"] <= c["three"]
                <= c["ranked"] <= c["n"] and c["wrongCount"] + c["accepted"] == c["acceptedCount"], "plan counts")
    return data


def collect():
    data = load(OUT / TAG / "scores.json")
    require(data["observer"] == app.revision() and data["measure"] == revision(), "roles changed")
    return validate(data)


def run():
    code = app.revision()
    score_code = revision()
    expert, periods = tables()
    truth = expand(expert)
    saved = load(BASE / "summary.json")
    require(saved["sha"] == code, "inactive role observer")
    readings = {tuple(row["key"]): row["reading"] for row in saved["observations"]}
    require(len(readings) == len(periods), "missing period summaries")
    books = reference(periods, truth, readings)
    folds = {c: omit(c, truth, books) for c in sorted({v.club for v in expert})}
    data = validate(dict(sensor=sensor(truth, folds, code), summary=summary(truth, periods, folds, readings),
                         observer=code, measure=score_code))
    save(OUT / TAG / "scores.json", data)
    print("sensor", data["sensor"]["known"])
    print("offline", data["summary"]["groups"]["all"]["arms"])


if __name__ == "__main__":
    run()

