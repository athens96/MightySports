"""Score frozen tennis output against the separately sealed visual review."""
from __future__ import annotations

import argparse
from collections import Counter
import math
from pathlib import Path

from common import CACHE, OUT, RAW, HERE, load, save, ratio, rates, summarize
from matchers import pair, describe
from rally import TAG, SIZES, SEAL, key, tasks, manifest, review, revision, validate, centered
from tools.racket_audit import compare as ball_score, labels

TOL = .2
STAGES = ("play", "player", "ball", "contact", "around", "linked")
CONDITIONS = tuple(s+"_"+c for c in ("full", "short") for s in SIZES)


def aligned(calls, refs, tol=TOL, timed_only=False):
    matches = pair(calls, refs, tol=tol, fields=() if timed_only else ("side",), times=("t",))
    return {j: i for i,j in matches}


def usable_ball(f):
    b = f["ball"]
    return b and b["q"] >= .1 and b.get("w") and b.get("x") is not None and b.get("y") is not None


def side_ok(p, side):
    return (p.get("x") is not None and p.get("y") is not None and p["side"] != "?"
            and (p["x"] < 11.885) == (side == "near"))


def investigate(frames, t, side):
    # Necessary, not sufficient, conditions from cameraTurn. Each stage needs
    # one candidate moment that also satisfies all preceding checks.
    flags = dict.fromkeys(STAGES[:-1], False)
    for j, f in enumerate(frames):
        if abs(f["t"]-t) > TOL + 1e-6 or f["status"] != "play":
            continue
        flags["play"] = True
        ids = {p["id"] for p in f["players"] if side_ok(p, side)}
        if not ids:
            continue
        flags["player"] = True
        if not usable_ball(f):
            continue
        flags["ball"] = True
        touch = f["contact"]
        if not touch or touch["q"] < .4 or touch["id"] not in ids:
            continue
        flags["contact"] = True
        def supports(step, delay):
            count = 0
            for k in range(j+step, len(frames) if step > 0 else -1, step):
                g = frames[k]
                if (g["status"] != "play" or g["scene"] != f["scene"]
                        or abs(f["t"] - g["t"]) > delay + 1e-6):
                    break
                if usable_ball(g):
                    count += 1
                    if count >= 2:
                        return True
            return False
        if supports(-1, .37) and supports(1, .34):
            flags["around"] = True
            break
    return flags


def check_one(doc, refs, fps):
    task = doc["task"]
    shift = task["first"]/fps
    pred = [dict(e, t=e["t"]+shift, known=e["known"]+shift) for e in doc["actions"]]
    matches = aligned(pred, refs)
    timed = aligned(pred, refs, timed_only=True)
    strict = aligned(pred, refs, tol=.1)
    rows = []
    for j,e in enumerate(refs):
        response = pred[matches[j]] if j in matches else None
        flags = investigate(doc["frames"], e["t"]-shift, e["side"])
        if response and not flags["around"]:
            raise ValueError("strike without the surrounding camera evidence")
        rows.append(dict(**e, **flags, timed=j in timed, strict=j in strict,
                         linked=response is not None, call=response))
    frames = doc["frames"]
    totals = dict(frames=len(frames), play=sum(f["status"] == "play" for f in frames),
                  players=sum(bool(f["players"]) for f in frames), balls=sum(bool(f["ball"]) for f in frames),
                  model=sum(bool(f["ball"] and f["ball"]["source"] != "motion") for f in frames),
                  contacts=sum(bool(f["contact"]) for f in frames), calls=len(pred),
                  both=sum(all(any(side_ok(p, s) for p in f["players"]) for s in ("near","far")) for f in frames))
    exchanges = []
    if task["target"] is None:
        linked = {pred[i]["t"]: j for j,i in matches.items()}
        for x in doc["exchange"]:
            a, b = (linked.get(x["exchange"][field]) for field in ("sent", "received"))
            exchanges.append(dict(usable=x["exchange"]["usable"], adjacent=a is not None and b == a+1,
                                  kind=x["kind"]))
    return dict(rows=rows, totals=totals, exchanges=exchanges,
                unmatched=[a for i,a in enumerate(pred) if i not in matches.values()])


def score(i, q, rev):
    fps = q["fps"]
    labels_full = [dict(t=x["frame"]/fps, **x) for x in q["touches"]]
    short = {e["frame"]:e for e in labels_full if centered(e["frame"], q["n"], fps) is not None}
    groups = {}
    truth = labels(RAW/"rack"/f"{i:04}.csv")
    for task in tasks(q):
        pred = load(CACHE/TAG/str(i)/(key(task)+".json"))
        validate(pred,task,q,rev)
        full = task["target"] is None
        ref = labels_full if full else [short[task["target"]]]
        outcome = check_one(pred, ref, fps)
        if full:
            # Same source-pixel threshold for both treatments. Score only provider marks.
            values = ball_score(dict(sport="tennis", fps=fps, frames=pred["frames"]), truth)
            if values["covered"] != len(truth):
                raise ValueError("missing reference observation")
            groups[task["size"]+"_full"] = dict(outcome, provider=values)
        else:
            part = groups.setdefault(task["size"]+"_short", dict(rows=[],totals=Counter()))
            part["rows"].extend(outcome["rows"])
            part["totals"].update(outcome["totals"])
    result = dict(clip=i, review=SEAL, impl=rev, fps=fps, frames=q["n"], note=q["note"], groups=groups)
    save(OUT / TAG / (str(i)+".json"), result)
    return result


def reduce_condition(group, clips):
    full = group.endswith("_full")
    rows, samples = [], Counter()
    for q in clips:
        g = q["groups"][group]
        rows.extend(g["rows"])
        samples.update(g["totals"])
    stages = {k:sum(e[k] for e in rows) for k in STAGES}
    if list(stages.values()) != sorted(stages.values(), reverse=True):
        raise ValueError("strike cascade")
    hits = [e for e in rows if e["linked"]]
    delays = [e["call"]["known"] - e["call"]["t"] for e in hits]
    def found(part):
        return dict(ref=len(part), linked=sum(e["linked"] for e in part))
    measures = dict(ref=len(rows), **stages, frames=dict(samples), timed=sum(e["timed"] for e in rows),
                    strict=sum(e["strict"] for e in rows), bySide={s:found([e for e in rows if e["side"] == s]) for s in ("near","far")},
                    high=found([e for e in rows if e["quality"] == "H"]), serve=found([e for e in rows if e["serve"]]),
                    swing=found([e for e in rows if not e["serve"]]), delay=describe(delays),
                    error=describe([e["call"]["t"] - e["t"] for e in hits]))
    if full:
        refs, attempts = [], []
        for q in clips:
            g = q["groups"][group]
            if g["totals"]["calls"] != len(g["unmatched"])+sum(e["linked"] for e in g["rows"]):
                raise ValueError("report count")
            vals = g["provider"]
            refs.append(dict(**rates(vals["hits"],vals["detected"],vals["visible"]), hidden=vals["hidden"], hiddenCalls=vals["hiddenCalls"]))
            attempts.extend(g["exchanges"])
        measures["provider"] = dict(**summarize(refs), **{k:sum(v[k]for v in refs) for k in ("hidden","hiddenCalls")})
        measures["exchange"] = dict(ref=sum(max(0,len(q["groups"][group]["rows"])-1) for q in clips),
                                    pred=len(attempts), adjacent=sum(x["adjacent"] for x in attempts),
                                    usable=sum(x["adjacent"] and x["usable"] for x in attempts))
    return measures


def collect(items=None):
    r = review()
    included = [i for i,q in r.items() if not q["exclude"]]
    if items is None:
        items = [load(OUT / TAG / (str(i)+".json")) for i in included]
    if sorted(q["clip"] for q in items) != included or len({q["impl"] for q in items}) != 1:
        raise ValueError("partial paired set")
    rows = []
    for clip in items:
        i, groups = clip["clip"], clip["groups"]
        if clip["review"] != SEAL or set(groups) != set(CONDITIONS):
            raise ValueError("tennis experiment mismatch")
        lookups = {g:{e["frame"]:e for e in v["rows"]} for g,v in groups.items()}
        targets = {e["frame"] for e in r[i]["touches"]}
        subset = {t for t in targets if centered(t,clip["frames"],clip["fps"]) is not None}
        for k, m in lookups.items():
            if set(m) != (targets if k.endswith("_full") else subset) or len(m) != len(groups[k]["rows"]):
                raise ValueError("unpaired strike")
        for e in r[i]["touches"]:
            row = dict(**e, t=e["frame"]/clip["fps"], paired=e["frame"] in subset, clip=i)
            for key,lookup in lookups.items():
                result = lookup.get(e["frame"])
                if result and any(result[k] != v for k,v in e.items()):
                    raise ValueError("different tennis annotation")
                row[key] = result
            rows.append(row)
    groups = {name: reduce_condition(name,items) for name in CONDITIONS}
    paired = [e for e in rows if e["paired"]]
    for name in CONDITIONS:
        groups[name]["paired"] = {k:sum(e[name][k] for e in paired) for k in STAGES}
    def contrast(left,right):
        return dict(shared=sum(x[left]["linked"] and x[right]["linked"] for x in paired),
                    first=sum(x[left]["linked"] and not x[right]["linked"] for x in paired),
                    second=sum(not x[left]["linked"] and x[right]["linked"] for x in paired),
                    neither=sum(not x[left]["linked"] and not x[right]["linked"] for x in paired))
    if (len(rows), len(paired), sum(e["serve"] for e in rows), sum(e["serve"] for e in paired)) != (107,91,11,0):
        raise ValueError("strike accounting")
    return dict(groups=groups, clips=len(items), reviewed=len(r), n=len(rows), paired=len(paired), seal=SEAL,
                excluded=[dict(clip=i,why=q["exclude"]) for i,q in r.items() if q["exclude"]],
                pairs={a+"-"+b:contrast(a,b) for a,b in (
                    ("native_full","small_full"),("native_short","small_short"),
                    ("native_full","native_short"),("small_full","small_short"))},
                notes={str(q["clip"]):q["note"] for q in items}, rows=rows,
                unlinked=[dict(clip=q["clip"], condition=key, **v)
                          for q in items for key, g in q["groups"].items() for v in g.get("unmatched", [])])


def csv_rows(data):
    for row in data["rows"]:
        for key in CONDITIONS:
            rec = row[key]
            if not rec:
                continue
            action = rec["call"] or {}
            yield dict(record="review", condition=key, **{k:row[k] for k in ("clip","frame","t","side","serve","quality","paired")},
                       **{k:rec[k] for k in (*STAGES,"timed","strict")},
                       **{"output_"+k:v for k,v in action.items()})
    for e in data["unlinked"]:
        yield dict(record="unlinked_output", condition=e["condition"], clip=e["clip"],
                   **{"output_"+k:e[k] for k in ("t","side","kind","known")})


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--ids", type=int, nargs="+")
    args = cli.parse_args()
    clips = manifest()
    rev = revision()
    results = [score(i, clips[i], rev) for i in (args.ids or clips)]
    if not args.ids:
        report = collect(results)
        for k,g in report["groups"].items():
            print(k,{j:g[j] for j in ("ref", *STAGES, "paired")})
        print("pairs",report["pairs"])
