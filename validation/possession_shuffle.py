"""Rearrange whole annotated possessions, preserving all per-player frequencies."""
from __future__ import annotations

from collections import Counter
from itertools import groupby

import numpy as np

from common import HERE, OUT, guard, load, save
from probook_source import need
import possession_labels as labels
import possession_match as pair

TAG = "possession-order"
SEED = 271223
TRIALS = 100
METHODS = ("actor","result")


def revision():
    return guard(TAG, [HERE/n for n in ("possession_shuffle.py", "possession_match.py","possession_labels.py",
                                         "PROBOOKS_ORDER.md","PROBOOKS_SHUFFLE.md")])


def groups(data, source):
    by_index = {}
    for clip in source["clips"]:
        by_index[clip["order"]] = dict(index=clip["index"], shots=[])
    for i,q in enumerate(data["shots"]):
        by_index[q["clip"]]["shots"].append(i)
    return [list(v) for _,v in groupby(by_index.values(), key=lambda q:q["index"])]


def assess(data, method, sample):
    base = set(map(tuple,data["pairs"][method]["fixed"]))
    fixed = set(map(tuple,sample["fixed"]))
    out = Counter(optimal=sample["count"], fixed=len(fixed), original=0, changed=0,
                  agree=0, originalAgree=0, changedAgree=0)
    for i,j in fixed:
        s,t = data["shots"][i],data["refs"][j]
        actor = s["who"]==t["who"]
        result = s["made"]==t["made"] and s["kind"]==t["kind"]
        need(actor if method=="actor" else result, "permutation leaks")
        where = "original" if (i,j) in base else "changed"
        out[where] += 1
        out[where+"Agree"] += int(actor and result)
        out["agree"] += int(actor and result)
    return out


def run():
    raw = labels.read()
    data = pair.read()
    seeds = np.random.Generator(np.random.PCG64(SEED))
    stamp = revision()
    for k,v in sorted(data.items()):
        blocks = groups(v,raw[k])
        rows = []
        for index in range(-3,TRIALS):
            if index==-3:
                order = list(range(len(blocks)))
            elif index==-2:
                # Match the prespecified half turn on files, not within-shot order.
                clips = [r for group in blocks for r in group]
                cut = len(clips)//2
                need(clips[cut-1]["index"] != clips[cut]["index"],"tie on boundary")
                clips = clips[cut:]+clips[:cut]
            elif index==-1:
                order = list(range(len(blocks)))[::-1]
            else:
                order = seeds.permutation(len(blocks)).tolist()
            if index!=-2:
                clips = [r for group in order for r in blocks[group]]
            result = {}
            for method in METHODS:
                trial = pair.compare(clips,v["shots"],v["refs"],method)
                result[method] = assess(v,method,trial)
                ref = "rotated" if index==-2 and method=="actor" else method if index==-3 else None
                if ref:
                    orig = v["pairs"][ref]
                    need(trial["count"]==orig["count"] and set(trial["fixed"])==set(map(tuple,orig["fixed"])),
                         "identity or half-turn mismatch")
            rows.append(result)
        save(OUT / TAG / (k+".json"),dict(impl=stamp,study=pair.revision(),rows=rows))
        print(k,len(rows),flush=True)


def read():
    study = pair.revision()
    stamp = revision()
    out = {}
    for p in sorted((OUT/TAG).glob("*.json")):
        r = load(p)
        need(r["impl"]==stamp and r["study"]==study and len(r["rows"])==TRIALS+3, "order experiment")
        out[p.stem] = r["rows"]
    need(len(out)==32, "order game count")
    return out


if __name__ == "__main__":
    run()
