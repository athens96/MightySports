"""Aggregate tennis outcomes by original broadcast, retaining the paired denominators."""
from __future__ import annotations

from collections import Counter
from itertools import chain
import zipfile

import numpy as np

from common import OUT, load, rates
from matchers import describe
from tracknet_source import ARCHIVE, RATES, inventory
import tracknet_align as align
import tracknet_arcs as arcs
import tracknet_labels as labels
import tracknet_score as score

TAG = score.TAG
GROUPS = ("all", *map(str, range(1, 11)))
SEED = 271227
TRIALS = 10000
STEPS = ("ref", *score.STAGES, "on", "onMatched", "pose", "poseMatched", "side")
TYPES = ("cross", "line", "middle")
LINKS = ("ref", "endpoints", "pairs", "adjacent", "usable", "kept", "dirRef", "dirEnds",
         "dirLinked", "dirShown", "dirAgree",
         *(kind+k for kind in TYPES for k in ("Ref", "Shown", "Agree")),
         *(a+"_"+b for a in TYPES for b in TYPES))
BALL = ("frames", "fullVisible", "sampled", "calls", "ref", "pred", "active", "two", "unmapped",
        "proposal", "gained", "lost", "px4", "px8", "px16",
        *(a+b for a in ("clear", "faint", "hidden", "outside") for b in ("", "Calls", "Hits")),
        *(a+b for a in ("motion", "network") for b in ("", "Hits", "Gains")))


def merge(parts, keys=()):
    c = Counter(dict.fromkeys(keys, 0))
    for part in parts:
        c.update(part)
    return dict(c)


def positive(q):
    return rates(q["tp"], q["pred"], q["ref"])


def timing(rows):
    nums = merge(m["metrics"] for m in rows)
    linked = list(chain.from_iterable(r["pairs"] for r in rows))
    delay = describe([a["delay"]/30 for a in linked])
    error = describe([a["error"]/30 for a in linked])
    if len(linked) != nums["tp"]:
        raise ValueError("event duration counts")
    return dict(nums, **positive(nums), delay=delay["medianAbs"], waitP90=delay["p90Abs"],
                absTime=error["mae"], p90Time=error["p90Abs"])


def aggregate_mode(rows, mode):
    data = [q["modes"][mode] for q in rows]
    stats = timing(data)
    layers = {k:merge((r["stages"][k] for r in data), STEPS) for k in score.TAGS}
    routes = merge((q["routes"] for q in data), LINKS)
    ball = merge((q["ball"] for q in data), BALL)
    px = rates(ball["px8"], ball["pred"], ball["ref"])
    assert layers["all"]["matched"] == stats["tp"] and stats["ref"] == layers["all"]["ref"]
    assert sum(layers[k]["ref"] for k in ("clear","faint","hidden","outside")) == stats["ref"]
    assert routes["dirShown"] == sum(routes[k+"Shown"] for k in TYPES)
    return dict(ball=dict(ball, **px), hit=stats, layers=layers, routes=routes)


def aggregate_arcs(rows, inp):
    seq = [q["arcs"][inp] for q in rows]
    scores = {}
    for key in seq[0]["scores"]:
        items = [x["scores"][key] for x in seq]
        scores[key] = dict(**timing(items), possible=sum(x["possible"] for x in items))
    return dict(n=sum(q["n"] for q in seq), available=sum(q["visible"] for q in seq),
                tested=sum(q["tested"] for q in seq), scores=scores)


def paired(rows, mode):
    a, b = ({(r["key"], item["ref"]) for r in rows for item in r["modes"][k]["pairs"]}
            for k in ("auto", mode))
    n = sum(r["marks"]["hit"] for r in rows)
    out = dict(ref=n, shared=len(a&b), gained=len(b-a), lost=len(a-b), neither=n-len(a|b))
    assert out["neither"] >= 0
    return out


def group(rows, alignment, complete):
    group_align = [alignment[r["key"]] for r in rows if r["ace"]]
    data = dict(clips=len(rows), refs=merge(r["marks"] for r in rows), ace=align.fold(group_align),
                arcs={k:aggregate_arcs(rows, k) for k in rows[0]["arcs"]})
    if complete:
        data.update(modes={k:aggregate_mode(rows,k) for k in RATES},
                    paired={k:paired(rows,k) for k in RATES if k != "auto"})
    return data


def sensitivity(left, right):
    if len(left) != len(right) or not left:
        raise ValueError("different comparison groups")
    idx = np.random.Generator(np.random.PCG64(SEED)).integers(0, len(left), size=(TRIALS,len(left)))

    def values(rows):
        a = np.array([[2*q["tp"], q["pred"]+q["ref"]] for q in rows], np.int64)
        if np.any(a[:,1] == 0):
            raise ValueError("empty group")
        draws = a[idx].sum(axis=1)
        return a[:,0]/a[:,1], draws[:,0]/draws[:,1], a[:,0].sum()/a[:,1].sum()

    u, a, av = values(left)
    v, b, bv = values(right)
    q = np.quantile(b-a, [.025,.975])
    return dict(base=round(float(av),7), other=round(float(bv),7), diff=round(float(bv-av),7),
                low=round(float(q[0]),7), high=round(float(q[1]),7),
                win=int((v>u).sum()), lose=int((v<u).sum()), tie=int((v==u).sum()))


def variations(groups):
    records = []
    for mode in RATES:
        if mode == "auto":
            continue
        for name in ("ball", "hit"):
            values = [[groups[g]["modes"][k][name] for g in GROUPS[1:]] for k in ("auto",mode)]
            records.append(dict(metric=name, first="auto", second=mode, **sensitivity(*values)))
    for key in ("uniform-H", "uniform-B", "camera-H", "camera-B"):
        for model in ("bare", "detail", "reference"):
            values = [[groups[g]["arcs"][k]["scores"][key] for g in GROUPS[1:]] for k in ("auto",model)]
            records.append(dict(metric=key, first="auto", second=model, **sensitivity(*values)))
    return records


def reference_only():
    book = inventory(False)
    vote = arcs.estimates("reference")
    rows = []
    with zipfile.ZipFile(ARCHIVE) as z:
        for key, row in book.items():
            marks = labels.read(z, row)
            rows.append(score.score_one(key, row, marks, {}, {}, {"reference": vote[key]}))
    return rows


def compact(r):
    row = {k:r[k] for k in ("key","game","clip","ace","marks")}
    if r["modes"]:
        row["modes"] = {m: dict(tp=v["metrics"]["tp"], pred=v["metrics"]["pred"],
                                seen=v["ball"]["ref"], ball=v["ball"]["px8"],
                                kept=v["routes"].get("kept",0)) for m,v in r["modes"].items()}
    return row


def assemble(rows, comparison, complete):
    groups = {k:group([r for r in rows if k=="all" or str(r["game"])==k], comparison["clips"], complete)
              for k in GROUPS}
    flags = groups["all"]["refs"]
    if (groups["all"]["ace"] != comparison["totals"] or flags["frames"] != 19835
            or flags["hit"] != 520 or flags["bounce"] != 527 or len(rows) != 95):
        raise ValueError("broadcast scope changed")
    return dict(groups=groups, clips=list(map(compact,rows)), complete=complete,
                intervals=variations(groups) if complete else [])


def collect(complete=True):
    rows = score.results() if complete else reference_only()
    comparison = align.result()
    pack = assemble(rows,comparison,complete)
    assert pack["groups"]["all"]["refs"] == load(OUT / labels.TAG / "summary.json")["totals"]
    return pack


def prefix(d):
    return {k:d[k] for k in ("game","clip","ace")}


def csv_files(pack):
    rows = score.results() if pack["complete"] else reference_only()
    book = align.result()["clips"]
    items = {k:[] for k in ("inputs","links","arcs","pixels","hits","links-play","stages","paired","changes")}
    for r in rows:
        base = prefix(r)
        items["inputs"].append(dict(**base,**r["marks"]))
        if r["ace"]:
            info = book[r["key"]]["totals"]
            row = {f"{part}_{k}":v for part, counts in info.items() for k,v in counts.items()}
            items["links"].append(dict(**base,**row))
        for source in r["arcs"]:
            d = aggregate_arcs([r],source)
            for choice, q in d["scores"].items():
                opt, kind = choice.split("-")
                items["arcs"].append(dict(**base,input=source,cut=arcs.THRESHOLDS[opt],event=kind,
                                          frames=d["n"],observed=d["available"],blocks=d["tested"],**q))
        if not r["modes"]:
            continue
        for mode in RATES:
            m = aggregate_mode([r],mode)
            k = dict(**base,mode=mode,hz=RATES[mode])
            for title,field in (("pixels","ball"), ("hits","hit"), ("links-play","routes")):
                items[title].append(dict(**k,**m[field]))
    if pack["complete"]:
        for game,g in pack["groups"].items():
            for mode,x in g["modes"].items():
                for cat, layer in x["layers"].items():
                    items["stages"].append(dict(game=game,mode=mode,group=cat,**layer))
            for mode,counts in g["paired"].items():
                items["paired"].append(dict(game=game,first="auto",second=mode,**counts))
        items["changes"] = pack["intervals"]
    return {"tracknet-"+k+".csv":v for k,v in items.items() if v}


if __name__ == "__main__":
    data = collect()
    print(data["groups"]["all"]["refs"])
    print({k:len(v) for k,v in csv_files(data).items()})

