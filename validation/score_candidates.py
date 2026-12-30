"""Score matched image indexes across specialist, cold, and serial decisions."""
from __future__ import annotations

from collections import Counter
import hashlib

from common import CACHE, OUT, load, rates, ratio, save, summarize
from candidates import TAG
from score_proball import compare, reference

STATES = ("play", "close", "off")
TEMPORAL = tuple(f"{mode}-{fps}" for mode in ("standard","detail") for fps in (25,30))


def paired(rows):
    counts = Counter()
    for before, after in rows:
        if (before["i"], before["n"]) != (after["i"], after["n"]):
            raise ValueError("changed target")
        if before["hit"] and after["hit"]:
            counts["both"] += 1
        if not before["hit"] and after["hit"]:
            counts["gained"] += 1
        if before["hit"] and not after["hit"]:
            counts["lost"] += 1
        counts["total"] += 1
        counts["visible"] += int(before["n"]>0)
        counts["a"] += int(before["call"])
        counts["b"] += int(after["call"])
        if not before["n"]:
            counts["hidden"] += 1
            counts["aEmpty"] += int(before["call"])
            counts["bEmpty"] += int(after["call"])
    return dict(counts)


def summarize_pairs(comparisons):
    raw = Counter()
    for item in comparisons:
        raw.update(item)
    a = rates(raw["both"]+raw["lost"],raw["a"],raw["visible"])
    b = rates(raw["both"]+raw["gained"],raw["b"],raw["visible"])
    if raw["total"] != raw["visible"]+raw["hidden"]:
        raise ValueError("wrong photo totals")
    return dict(before=a, after=b, both=raw["both"], gained=raw["gained"], lost=raw["lost"], all=raw["total"],
                hidden=raw["hidden"], emptyBefore=raw["aEmpty"], emptyAfter=raw["bEmpty"])


def score(key, labels, signature):
    def app(name):
        return load(OUT / ("proball-"+name) / (key+".json"))["tests"]
    source = load(CACHE / TAG / (key+".json"))
    cold = load(CACHE / "proball-standard-0" / (key+".json"))
    if source["hashes"] != cold["hashes"] or source["signature"] != signature or source["key"] != key:
        raise ValueError("different image inputs")
    rows = app("standard-0")
    detail = app("detail-0")
    if len(rows) != len(labels) or any(q["i"] != i or q["state"] not in STATES for i,q in enumerate(rows)):
        raise ValueError("missing cold decisions")
    comparison = []
    any_hit = 0
    for i,(q,r) in enumerate(zip(rows,source["rows"],strict=True)):
        if r["i"] != i:
            raise ValueError("wrong source clock")
        def evaluate(point):
            return compare(dict(i=i,t=0.,state=q["state"],ball=point),source,labels[i])
        options = r["candidates"]
        top = evaluate(options[0] if options else None)
        any_hit += int(any(evaluate(p)["hit"] for p in options))
        comparison.append((q,top))
    table = {state:paired((a,b) for a,b in comparison if a["state"]==state) for state in STATES}
    sequences = {k:paired((rows[r["i"]],r) for r in app(k)) for k in TEMPORAL}
    save(OUT / TAG / (key+".json"), dict(key=key, sameCold=rows==detail, byState=table,
                                          total=paired(comparison), ceiling=any_hit, serial=sequences))


def aggregate():
    files = sorted((OUT/TAG).glob("*.json"))
    if len(files) != 10:
        raise ValueError("missing source")
    groups = [load(p) for p in files]
    by_state = {k:summarize_pairs(r["byState"][k] for r in groups) for k in STATES}
    times = {k:summarize_pairs(r["serial"][k] for r in groups) for k in TEMPORAL}
    totals = summarize_pairs(r["total"] for r in groups)
    if totals["all"] != 1450 or sum(d["all"] for d in by_state.values()) != 1450:
        raise ValueError("incomplete paired comparison")
    return dict(total=totals, states=by_state, serial=times, ceiling=sum(x["ceiling"] for x in groups),
                identical=sum(x["sameCold"] for x in groups),
                improved=sum((x["total"].get("gained",0) > x["total"].get("lost",0)) for x in groups))


if __name__ == "__main__":
    truth = reference()
    signature = hashlib.sha256((OUT/(TAG+"-implementation.json")).read_bytes()).hexdigest()
    for name, labels in truth.items():
        score(name,labels,signature)
    report = aggregate()
    print("total",report["total"],report["ceiling"],flush=True)
    for k,d in report["states"].items():
        print(k,d["before"]["tp"],d["after"]["tp"],d["emptyAfter"],flush=True)

