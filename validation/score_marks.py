"""Compare normal tracking, actual single-photo setup and identical named ideal marks."""
from __future__ import annotations

from pathlib import Path
from zipfile import ZipFile

import numpy as np

from common import CACHE, OUT, load, save
from field import TAG as ORIGINAL, TS, revision, test_sequences, ts_ref, ticks
from field_truth import world_refs
from mark_review import options
from mark_transfer import TAG, ARMS, RATES, SEAL, implementation, review, marks_for
from registration import report
from score_field import checked, quantile, track

METHODS = ("continuous", *ARMS)


def compare(fps, poses, menu):
    stamp, rows = review()
    auto = load(OUT/ORIGINAL/f"travel-{fps}.json")
    hashes = {k:d["digest"] for k,d in load(OUT/f"{ORIGINAL}-inputs.json").items()}
    rev, adapter = revision(), implementation()
    results = []
    with ZipFile(TS) as z:
        for i,(k,paths) in enumerate(test_sequences(z).items()):
            main = auto["tests"][i]
            if (main["key"] != k or auto["assumed"] != fps or list(stamp["images"])[i] != k):
                raise ValueError("clip order")
            ref = ts_ref(z, paths[0])
            a = np.asarray(marks_for(i,menu,rows))
            b = np.asarray(marks_for(i,menu,rows,ref))
            diffs = np.linalg.norm((a[:,:2]-b[:,:2])*[1280,720], axis=1)
            group = {v["kind"]:v for v in main["views"] if v["kind"] == "continuous"}
            source = load(CACHE/ORIGINAL/"sequences"/f"{i:02}-{fps}-auto.json")
            checked(source,rev,hashes)
            failures = {}
            for arm in ARMS:
                pred = load(CACHE/TAG/f"{i:02}-{fps}-{arm}.json")
                checked(pred,rev,hashes)
                if (pred["key"],pred["names"],pred["arm"],pred["assumed"],pred["marks"],pred["adapter"],
                        pred["rate"],pred["seal"])!=(k,paths,arm,fps,len(diffs),adapter,6,SEAL):
                    raise ValueError("wrong test cell")
                if [(p["i"],p["t"]) for p in pred["predicted"]] != list(ticks(len(paths),6,fps)):
                    raise ValueError("clock")
                for u,v in zip(pred["predicted"],source["predicted"],strict=True):
                    if u["digest"] != v["digest"] or u["i"] != v["i"]:
                        raise ValueError("different image")
                outcome, = track(k,paths,pred["predicted"],poses)
                outcome["kind"] = arm
                group[arm] = outcome
                failures[arm] = pred["unavailable"]
            if len({tuple(v["index"] for v in q["rows"]) for q in group.values()}) != 1:
                raise ValueError("different indices in paired test")
            results.append(dict(index=i, key=k, note=rows[str(i)]["note"], errors=diffs.tolist(), failures=failures, methods=group))
    if len(results)!=10:
        raise ValueError("clip count")
    save(OUT/TAG/f"{fps}.json",dict(assumed=fps, seal=SEAL, tests=results))


def reduce(rows):
    scores = [r for clip in rows for r in clip["rows"]]
    steps = [s for clip in rows for s in clip["steps"]]
    jumps = [v["median"] for v in steps if v["median"] is not None]
    summary = report(scores)
    summary.update(pairs=len(steps), linked=len(jumps), jump=quantile(jumps), changed=sum(v["changed"] for v in steps))
    return summary


def paired_summary(views):
    keys = tuple(views)
    seen = {}
    for key in keys:
        seq = []
        for v in views[key]:
            for s in v["rows"]:
                seq.append((s["sequence"],s["index"],(s["fit"] or {}).get("median")))
        seen[key] = seq
    points = list(zip(*seen.values(),strict=True))
    if any(len({x[:2] for x in row})!=1 for row in points):
        raise ValueError("unpaired views")
    ok = [tuple(v[2] for v in row) for row in points if all(q[2] is not None for q in row)]
    close = [{r[:2] for r in seen[k] if r[2] is not None and r[2]<=2} for k in keys]
    return dict(n=len(ok), medians={k:quantile([r[j] for r in ok]) for j,k in enumerate(keys)},
                closer=sum(r[1]<r[0] for r in ok), farther=sum(r[1]>r[0] for r in ok),
                gained=len(close[1]-close[0]), lost=len(close[0]-close[1]), both=len(close[0]&close[1]))


def series(fps):
    result = load(OUT/TAG/f"{fps}.json")
    if (result["seal"],result["assumed"],len(result["tests"])) != (SEAL,fps,10):
        raise ValueError("stale pitch outcomes")
    return result["tests"]


def collect():
    stamp, marks = review()
    clips, rates = [], {}
    first = None
    for fps in RATES:
        tests = series(fps)
        errors = [e for q in tests for e in q["errors"]]
        if len(errors) != stamp["points"]:
            raise ValueError("mark count")
        if first is None:
            first = errors
        elif first != errors:
            raise ValueError("marks changed with clock")
        modes = {k:[q["methods"][k]for q in tests] for k in METHODS}
        summaries = {k:reduce(c) for k,c in modes.items()}
        paired = paired_summary(modes)
        if (summaries["continuous"]["available"]!=summaries["placed"]["available"]
                or summaries["placed"]["below"]["2"]!=paired["gained"]+paired["both"]
                or summaries["continuous"]["below"]["2"]!=paired["lost"]+paired["both"]):
            raise ValueError("score disagreement")
        pictures = [s for q in modes["placed"] for s in q["rows"]]
        if any(s["marked"] and not s["mapped"] for s in pictures):
            raise ValueError("unmapped image reported manual marks")
        given = report([s for s in pictures if s["marked"]])
        fallback = report([s for s in pictures if not s["marked"]])
        if given["images"] + fallback["images"] != summaries["placed"]["images"]:
            raise ValueError("unknown mapping source")
        rates[str(fps)] = dict(methods=summaries, paired=paired, manual=given, automatic=fallback,
                      refused={k:sum(bool(q["failures"][k]) for q in tests) for k in ARMS})
        if fps == 25:
            for q in tests:
                clips.append(dict(index=q["index"]+1,n=len(q["errors"]),key=q["key"],median=quantile(q["errors"]),
                    note=q["note"],failures=q["failures"],
                    methods={k:reduce([v]) for k,v in q["methods"].items()}))
    return dict(byRate=rates,clips=clips,points=len(first),median=quantile(first),p90=quantile(first,.9),seal=SEAL)


def csv_rows():
    for fps in RATES:
        for q in series(fps):
            for k,d in q["methods"].items():
                for j,r in enumerate(d["rows"]):
                    fit = r["fit"] or {}
                    step = d["steps"][j-1] if j else {}
                    yield dict(clip=q["index"]+1,sequence=q["key"],assumed_fps=fps,mode=k,
                          first_image_marks=0 if k=="continuous" else len(q["errors"]),
                          first_image_px=quantile(q["errors"]) if k=="placed" else None,
                          rejected=bool(q["failures"].get(k)), frame=r["image"],t=r["t"],state=r["state"],
                          mapped=r["mapped"],marked=r["marked"],references=r["anchors"],
                          median_m=fit.get("median"),p90_m=fit.get("p90"),jump_m=step.get("median"),
                          distance10_error_m=r.get("delta10",{}).get("median"),distance30_error_m=r.get("delta30",{}).get("median"))


if __name__ == "__main__":
    poses = dict(world_refs("ts"))
    menu = options()
    for hz in RATES:
        compare(hz, poses, menu)
    d = collect()
    for hz,q in d["byRate"].items():
        print(hz, q["paired"], q["refused"])
        for k,u in q["methods"].items():
            print(k,u["accepted"],u["available"],u["marked"],u["median"],u["below"],u["jump"])
