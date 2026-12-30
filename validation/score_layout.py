"""Aggregate reference coverage, ranking and default plan specificity.

All top-k rates condition on both a comparable class and an available
geometric ranking. Kept separate from unsupported, ambiguous and missing cases.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from pathlib import Path

import layout
import layout_limits
from common import CACHE, OUT, load, save

TAG = "layout-report"
MODES = ("observed","full","attack","defence")
LIMITS = layout_limits.LIMITS
FIELDS = ("labelled", "supported", "ten", "ranked", "comparable", "top1", "top3", "back",
          "weak", "close", "decided", "singleHit", "accept", "also", "every",
          "changed", "latest", "opening")
DIAGNOSTIC = ("n","met","alone","missed","alternatives","any","single","all","wrongOnly")


def blank(keys):
    return Counter(dict.fromkeys(keys,0))


def add(counts, label, q, menu):
    counts["labelled"] += 1
    counts["supported"] += int(label in menu)
    if q is None:
        return False
    counts["ten"] += int(q["n"] == 10)
    if not q.get("top"):
        return False
    choices, passed = q["top"], q["met"]
    if (not (q["n"] == 10 and len(choices) == len(set(choices)) == 3 and
             set(choices + passed) <= set(menu) and len(set(passed)) == len(passed))
            or bool(q["weak"]) != (not passed) or choices[:min(3,len(passed))] != passed[:3]):
        raise ValueError("invalid formation rank")
    counts["ranked"] += 1
    if label not in menu:
        return False
    counts["comparable"] += 1
    correct = label == choices[0]
    counts["top1"] += correct
    counts["top3"] += label in choices
    counts["back"] += label[0] == choices[0][0]
    counts["weak"] += q["weak"]
    counts["close"] += q["close"]
    if not q["weak"] and not q["close"]:
        counts["decided"] += 1
        counts["singleHit"] += correct
    counts["accept"] += label in passed
    counts["also"] += label in passed and len(passed)>1
    counts["every"] += len(passed)==len(menu)
    if "initial" in q and q["initial"] != label and q["initial"] in menu:
        counts["changed"] += 1
        counts["latest"] += correct
        counts["opening"] += q["initial"] == choices[0]
    return True


def diagnostic(counts, reference, masks, radius):
    accepted = [name for name,r in masks.items() if r is not None and r <= radius]
    target = reference in accepted
    counts["n"] += 1
    counts["met"] += target
    counts["alone"] += target and len(accepted)==1
    counts["missed"] += not target
    counts["alternatives"] += len(accepted) - int(target)
    counts["any"] += len(accepted) > 0
    counts["single"] += len(accepted)==1
    counts["all"] += len(accepted)==len(masks)
    counts["wrongOnly"] += not target and len(accepted)>0


def compare(rows, mode, menu, delta=0, sweep=None, split=None):
    coordinate = mode in layout.ARMS
    shift = str(delta)
    if sweep is not None and (delta != 0 or not coordinate or len(sweep) != len(rows)):
        raise ValueError("not primary")
    all_counts = blank(FIELDS)
    by = defaultdict(lambda:blank(FIELDS))
    predictions = Counter()
    confusion = defaultdict(Counter)
    limits = {str(r):blank(DIAGNOSTIC) for r in LIMITS} if sweep is not None else {}
    for i,row in enumerate(rows):
        q = row[mode].get(shift) if coordinate else row[mode]
        if split is not None and q["shifted"] != split:
            continue
        label = row["label"] if coordinate else q["label"]
        ok = add(all_counts,label,q,menu)
        if split is None and delta==0:
            add(by[label],label,q,menu)
            if q and q.get("top"):
                confusion[label][q["top"][0]] += 1
        if not ok:
            continue
        predictions[label] += 1
        if sweep is not None:
            result = sweep[i]
            masks = result[mode]["0"]
            if (result["event"] != row["event"] or result["label"] != label or not masks or
                    set(masks)!=set(menu) or {k for k,v in masks.items() if v is not None}!=set(q["met"])):
                raise ValueError("not a paired limit check")
            for r in LIMITS:
                diagnostic(limits[str(r)],label,masks,r)
    if sum(predictions.values())!=all_counts["comparable"]:
        raise ValueError("invalid match counts")
    if sweep is not None:
        q = limits["8"]
        if (q["n"],q["met"],q["met"]-q["alone"],q["all"]) != (
                all_counts["comparable"],all_counts["accept"],all_counts["also"],all_counts["every"]):
            raise ValueError("sweep and baseline disagree")
    return dict(counts=all_counts,byLabel=dict(by),labels=predictions,limits=limits,
                predictions={k:dict(c) for k,c in confusion.items()})



def most(counter):
    return min(counter,key=lambda k:(-counter[k],k))


def backs(labels):
    counts = Counter()
    for name, n in labels.items():
        counts[name[0]] += n
    return counts


def baseline(group):
    # Only compare systems on the same events, and learn the most frequent
    # reference using other matches. Variants have separate denominators.
    labels = Counter()
    for r in group:
        labels.update(r["labels"])
    for r in group:
        training = labels - r["labels"]
        if not training:
            raise ValueError("no held-out baseline")
        common = most(training)
        line = most(backs(training))
        r["naive"] = common
        r["naiveBack"] = line
        r["counts"].update(baseTop=r["labels"].get(common,0),
                           baseBack=backs(r["labels"]).get(line,0))


def totals(rows):
    result = Counter()
    for row in rows:
        result.update(row)
    return dict(result)


def combine(groups, main=True):
    scores = totals(q["counts"] for q in groups)
    if not (0<=scores["singleHit"]<=scores["decided"]<=scores["comparable"]<=scores["supported"]<=scores["labelled"]
            and scores["top1"]<=scores["top3"]<=scores["comparable"]<=scores["ranked"]<=scores["ten"]
            and scores["every"]<=scores["also"]<=scores["accept"]<=scores["comparable"]
            and scores["latest"] + scores["opening"] <= scores["changed"]):
        raise ValueError("inconsistent coverage")
    scores.update(games=len(groups), contributed=sum(g["counts"]["comparable"]>0 for g in groups))
    if not main:
        return scores
    out = {}
    for name in sorted({k for g in groups for k in g["byLabel"]}):
        counts = totals(g["byLabel"].get(name,{}) for g in groups)
        calls = totals(g["predictions"].get(name,{}) for g in groups)
        if sum(calls.values())!=counts["ranked"] or calls.get(name,0)!=counts["top1"]:
            raise ValueError("confusion matrix")
        out[name] = dict(**counts,calls=calls)
    if sum(r["labelled"] for r in out.values()) != scores["labelled"]:
        raise ValueError("unidentified label")
    return dict(counts=scores,labels=out)


def process(source,revision,sweep_rev):
    all_games=[]
    menu=None
    for key, name in layout.games(source).items():
        doc = load(CACHE/layout.TAG/source/(key+".json"))
        if (doc["key"],doc["source"],doc["group"],doc["revision"],doc["limit"]) != (key,source,name,revision,8):
            raise ValueError("invalid geometry cache")
        if menu is None:
            menu = doc["choices"]
        if menu != doc["choices"]:
            raise ValueError("different catalogue")
        rows = doc["rows"]
        item = dict(key=key, group=name, primary={}, checks={}, counts=doc["counts"])
        if source=="skill":
            sweep = load(CACHE/layout_limits.TAG/(key+".json"))
            if (sweep["key"],sweep["revision"],sweep["digests"],sweep["choices"])!=(key,sweep_rev,doc["digests"],menu):
                raise ValueError("sweep metadata")
            for k in layout.ARMS:
                item["primary"][k] = compare(rows,k,menu,sweep=sweep["rows"])
                item["checks"][k] = {str(d):compare(rows,k,menu,delta=d) for d in (-5,5)}
        else:
            for k in MODES[2:]:
                item["primary"][k] = compare(rows,k,menu)
                item["checks"][k] = {code:compare(rows,k,menu,split=b) for code,b in (("initial",False),("shift",True))}
        all_games.append(item)
    if not all_games:
        raise ValueError("missing feeds")
    for mode in all_games[0]["primary"]:
        baseline([q["primary"][mode] for q in all_games])
    return dict(games=all_games, choices=menu, counts=totals(q["counts"] for q in all_games),
                revision=revision, sweep=sweep_rev)


def collect():
    skill, sb = [load(OUT/TAG/(s+".json")) for s in layout.SOURCES]
    if (len(skill["games"]),len(sb["games"]),skill["counts"]["labelled"],sb["counts"]["views"],
            skill["counts"]["passes"]) != (20,425,9383,322034,16072):
        raise ValueError("wrong layout counts")
    if (skill["revision"]!=sb["revision"] or skill["choices"]!=sb["choices"] or len(skill["choices"])!=12):
        raise ValueError("mixed layout evaluations")
    groups = {}
    for data in (skill,sb):
        matches = data["games"]
        for key in matches[0]["primary"]:
            g = combine([m["primary"][key] for m in matches])
            g["checks"] = {s:combine([m["checks"][key][s] for m in matches],False)
                           for s in matches[0]["checks"][key]}
            if key in layout.ARMS:
                g["limits"] = {str(n): totals(m["primary"][key]["limits"][str(n)] for m in matches) for n in LIMITS}
                if any(q["labelled"]!=g["counts"]["labelled"] for q in g["checks"].values()):
                    raise ValueError("time offset changed population")
            else:
                if any(sum(q[j] for q in g["checks"].values())!=g["counts"][j] for j in FIELDS):
                    raise ValueError("missing shift status")
            groups[key] = g
    return dict(groups=groups, choices=skill["choices"], skill=skill["counts"], snapshots=sb["counts"])


def csv_rows():
    for source in layout.SOURCES:
        for m in load(OUT/TAG/(source+".json"))["games"]:
            for mode,cell in m["primary"].items():
                yield dict(source=source, game=m["key"], group=m["group"], mode=mode,
                           held_out_most_frequent=cell["naive"],held_out_back_line=cell["naiveBack"], **cell["counts"])


def limit_rows():
    for m in load(OUT/TAG/"skill.json")["games"]:
        for k in layout.ARMS:
            for radius, row in m["primary"][k]["limits"].items():
                yield dict(game=m["key"], group=m["group"], mode=k, metres=radius, **row)


if __name__=="__main__":
    revision, limits = layout.revision(), layout_limits.revision()
    for source in layout.SOURCES:
        data = process(source,revision,limits)
        save(OUT/TAG/(source+".json"),data)
        print(source,data["counts"],flush=True)
    report = collect()
    for k,q in report["groups"].items():
        print(k,q["counts"])

