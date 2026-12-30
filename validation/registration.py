"""Tables for calibration, grouped by actual reference type and clock."""
from __future__ import annotations

from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from common import CACHE, OUT, load, ratio
from field import COLD, TAG
from field_truth import GRID, visible_grid, warp, world_refs
from score_field import quantile

SERIES = (25, 30)


def report(rows):
    eligible = [r for r in rows if r["anchors"]]
    known = [r for r in eligible if r["fit"]]
    residuals = [r["fit"]["median"] for r in known]
    n = len(rows)
    mapped = sum(r["mapped"] for r in rows)
    accepted = len(known)
    rotated = [r for r in known if r.get("rotated") is not None]
    if sum(r["mapped"] for r in eligible) != accepted:
        raise ValueError("eligible but unscored field view")
    output = dict(images=n, mapped=mapped, mappingRate=ratio(mapped, n),
                  available=len(eligible), accepted=accepted, coverage=ratio(accepted,len(eligible)),
                  references=sum(r["anchors"] for r in eligible),
                  projected=sum(r["anchors"] for r in known),
                  hits=sum(r["fit"]["hits"] for r in known),
                  median=quantile(residuals), p90=quantile(residuals,.9),
                  below={str(k):sum(dist <= k for dist in residuals) for k in (1,2,5)},
                  marked=sum(r["marked"] for r in rows),
                  statuses=dict(Counter(r["state"] for r in rows)))
    if rotated:
        if len(rotated) != accepted:
            raise ValueError("mixing calibration references")
        output["symmetry"] = dict(close=sum(min(r["rotated"], r["fit"]["median"]) <= 2 for r in rotated),
                                  strict=sum(r["fit"]["median"] <= 2 for r in rotated),
                                  favoursRotation=sum(r["rotated"] < r["fit"]["median"] for r in rotated))
    for k in (10,30):
        key = "delta" + str(k)
        distances = [r[key]["median"] for r in known if key in r and r[key]["median"] is not None]
        output[key] = dict(n=len(distances), median=quantile(distances), p90=quantile(distances,.9))
    return output


def source(kind):
    doc = load(OUT / TAG / f"{kind}.json")
    rows = doc["rows"]
    if (doc["kind"] != kind or len(rows) != COLD[kind]
            or len({(r["sequence"],r["image"]) for r in rows}) != len(rows)):
        raise ValueError(("wrong pitch test split",kind))
    data = report(rows)
    if kind == "sn":
        games = set(r["match"] for r in rows)
        by = defaultdict(list)
        for r in rows:
            by[r["league"]].append(r)
        data.update(matches=len(games), byLeague={k:dict(**report(group),matches=len(set(r["match"] for r in group)))
                                                  for k,group in by.items()})
        data["sensitivity"] = report([r for r in rows if r["anchors"] >= 3])
        data["thresholds"] = [1,2,5]
        line = [r["lineError"] for r in rows if r["lineError"] is not None]
        data["straight"] = dict(n=len(line), median=quantile(line), p90=quantile(line,.9))
    return data


def motion(fps):
    data = load(OUT / TAG / f"travel-{fps}.json")
    if data["assumed"] != fps or len({q["key"] for q in data["tests"]}) != 10:
        raise ValueError("TS groups")
    methods = ("cold","continuous","seeded")
    pairs = {v:[] for v in methods}
    scenes = {v:[] for v in methods}
    series = []
    for test in data["tests"]:
        indices = set()
        if set(v["kind"] for v in test["views"]) != set(methods):
            raise ValueError("missing time comparison")
        for view in test["views"]:
            method = view["kind"]
            indices.add(tuple(r["index"] for r in view["rows"]))
            if view["rows"][0]["index"] == 0 or len(view["steps"]) + 1 != len(view["rows"]):
                raise ValueError("initial view must be held out")
            pairs[method].extend(view["steps"])
            scenes[method].extend(view["rows"])
        if len(indices) != 1:
            raise ValueError("unpaired sequences")
        series.append(dict(key=test["key"], first=test["initial"], available=test["unavailable"] is None))
    result = {}
    for method in methods:
        steps = pairs[method]
        q = report(scenes[method])
        connected = [p["median"] for p in steps if p["median"] is not None]
        q["jump"] = dict(pairs=len(steps), overlap=sum(p["count"]>0 for p in steps),
                         changed=sum(p["changed"] for p in steps), linked=len(connected),
                         median=quantile(connected), p90=quantile(connected,.9),
                         close=sum(d <= 2 for d in connected))
        result[method] = q
    # A change in availability changes the error sample as well. Keep a
    # paired subset when comparing methods that found the same ground.
    shared = [triple for triple in zip(*(scenes[k] for k in methods), strict=True)
              if all(q["fit"] for q in triple)]
    linked = [triple for triple in zip(*(pairs[k] for k in methods), strict=True)
              if all(q["median"] is not None for q in triple)]
    paired = {name:dict(n=len(shared),median=quantile([q[i]["fit"]["median"] for q in shared]),
                            pairs=len(linked),jump=quantile([q[i]["median"] for q in linked]))
              for i,name in enumerate(methods)}
    return dict(fps=fps, clips=len(series), details=series, methods=result, paired=paired)


def illustrated_sequences(fps, placed=None):
    # Show a sparse subset of evaluated 1 m grid cells, not source photos
    # or camera parameters. Error summaries still use every visible cell.
    subset = ((GRID[:,0]-.5) % 8 == 4) & ((GRID[:,1]-.5) % 8 == 2)
    refs = dict(world_refs("ts"))
    tests = load(OUT / TAG / f"travel-{fps}.json")["tests"]
    clips = []
    for idx, case in enumerate(tests):
        raw, informed = [load(CACHE/TAG/"sequences"/f"{idx:02}-{fps}-{mode}.json")
                         for mode in ("auto","marked")]
        if case["key"] != raw["key"] or case["key"] != informed["key"]:
            raise ValueError("travel sequence changed")
        views = {v["kind"]:v for v in case["views"]}
        if placed is not None:
            annotation = placed["tests"][idx]
            observed = load(CACHE/placed["tag"]/f"{idx:02}-{fps}-placed.json")
            if (annotation["key"] != case["key"] or observed["key"] != case["key"]
                    or observed["names"] != raw["names"] or len(observed["predicted"]) != len(raw["predicted"])):
                raise ValueError("placement data and automatic replay disagree")
            views["placed"] = annotation["methods"]["placed"]
        samples = []
        for j,(auto, marked) in enumerate(zip(raw["predicted"][1:], informed["predicted"][1:], strict=True)):
            name = raw["names"][auto["i"]]
            visible, pixels = visible_grid(refs[name])
            use = visible & subset
            if not use.any():
                raise ValueError("need visible demonstration points")
            points = GRID[use].tolist()
            measures = []
            sides = [("continuous", auto), ("seeded", marked)]
            if placed is not None:
                manual = observed["predicted"][j+1]
                if (manual["t"], manual["digest"]) != (auto["t"], auto["digest"]):
                    raise ValueError("manual replay used different clock or frames")
                sides.append(("placed", manual))
            for group, obs in sides:
                data = views[group]["rows"][j]
                if (data["index"], data["image"]) != (obs["i"], Path(name).stem):
                    raise ValueError("geometry and scores out of sync")
                jump = views[group]["steps"][j-1]["median"] if j else None
                value = (data["fit"] or {}).get("median")
                if (value is None) != (obs["matrix"] is None):
                    raise ValueError("inconsistent registration indicator")
                projected = (warp(obs["matrix"],pixels[use]).round(3).tolist()
                             if obs["matrix"] is not None else [])
                measures.append(dict(error=value, jump=jump, estimated=projected,
                                     size=data["anchors"],marked=obs["marked"]))
            samples.append(dict(frame=auto["i"]+1, t=auto["t"], expected=points, measures=measures))
        clips.append(dict(index=idx+1, side=case["key"].split("/",1)[0], samples=samples))
    return clips


def collect(placed=None):
    return dict(**{kind:source(kind) for kind in COLD},
                travel={str(fps):motion(fps) for fps in SERIES},
                traces=illustrated_sequences(25, placed))


def csv_rows():
    def record(kind,r,mode="cold",assumption=None):
        fit = r["fit"] or {}
        return dict(source=kind, sequence=r["sequence"], frame=r["image"], mode=mode,
                    fps_assumption=assumption, match=r.get("match"), league=r.get("league"),
                    state=r["state"], players=r["players"], located=r["located"], marked=r["marked"],
                    mapped=r["mapped"], references=r["anchors"], points_2m=fit.get("hits"),
                    median_m=fit.get("median"), p90_m=fit.get("p90"),
                    rotated_m=r.get("rotated"), line_residual_m=r.get("lineError"),
                    distance10_error_m=r.get("delta10",{}).get("median"),
                    distance30_error_m=r.get("delta30",{}).get("median"))
    for k in COLD:
        for r in load(OUT / TAG / f"{k}.json")["rows"]:
            yield record(k,r)
    for fps in SERIES:
        for case in load(OUT / TAG / f"travel-{fps}.json")["tests"]:
            for view in case["views"]:
                for i,r in enumerate(view["rows"]):
                    step = view["steps"][i-1] if i else {}
                    yield dict(**record("ts",r,view["kind"],fps),
                               jump_m=step.get("median"), jump_p90_m=step.get("p90"),
                               shared_ground=step.get("count"), visibility_changed=step.get("changed"))

