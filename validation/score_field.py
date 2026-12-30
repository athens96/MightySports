"""Score accepted homographies and abstentions. No results are used to fit them.

Distances are absolute pitch metres on a normalized 105 x 68 field. The
per-image median and inclusion criteria are fixed across operating points.
This is distinct from the SoccerNet challenge's pixel-space JaC criterion.
"""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import math
from pathlib import Path

import numpy as np

from common import CACHE, OUT, load, ratio, save
from field import COLD, TAG, TS, revision, test_sequences, ticks
from field_truth import GRID, PITCH, SEGMENTS, SN_RANGE, sn_refs, visible_grid, warp, world_refs
import zipfile


def checked(doc, signature, hashes):
    if doc["revision"] != signature or doc["inputs"] != hashes:
        raise ValueError("inconsistent field inference")
    for p in doc["predicted"]:
        if p["matrix"] is not None and (p["state"] != "play" or np.asarray(p["matrix"]).shape != (3, 3)):
            raise ValueError("unexpected valid transform")
        if p["onBoard"] > p["players"]:
            raise ValueError("invalid mapped player count")


def predictions(kind, signature, hashes):
    data = {}
    files = sorted((CACHE/TAG/kind).glob("*.json"))
    for f in files:
        doc = load(f)
        checked(doc, signature, hashes)
        if doc["kind"] != kind:
            raise ValueError(kind)
        for name, digest, result in zip(doc["names"], doc["hashes"], doc["predicted"], strict=True):
            if name in data or result["marked"] or result["t"] != 0:
                raise ValueError("must start from an empty state")
            data[name] = dict(digest=digest, **result)
    if len(data) != COLD[kind]:
        raise ValueError((kind, len(data), COLD[kind]))
    return data


def quantile(values, p=.5):
    if not len(values):
        return None
    v = float(np.quantile(values, p))
    if not math.isfinite(v):
        raise ValueError("nonfinite distance")
    return round(v, 6)


def projected(h, pixels, truth):
    if h is None or len(truth) == 0:
        return None
    xy = warp(h, pixels)
    err = np.linalg.norm(xy - truth, axis=1)
    if not np.isfinite(err).all():
        raise ValueError("nonfinite projection")
    return dict(median=quantile(err), p90=quantile(err, .9), hits=int((err <= 2).sum()),
                count=len(truth), maximum=round(float(err.max()), 5))


def observation(name, output, n):
    return dict(image=Path(name).stem, sequence=output.get("sequence"), state=output["state"],
                mapped=output["matrix"] is not None, players=output["players"], located=output["onBoard"],
                marked=output["marked"], anchors=int(n))


def grid_score(name, prediction, ref):
    visible, pixels = visible_grid(ref)
    result = observation(name, prediction, visible.sum())
    fit = projected(prediction["matrix"], pixels[visible], GRID[visible])
    result.update(fit=fit)
    if fit:
        # Errors in two relative distances relevant to support and line depth.
        # Pairs are 10 m and 30 m apart, sampled across both pitch axes.
        positions = np.full((105, 68, 2), np.nan)
        positions.reshape(-1, 2)[visible] = warp(prediction["matrix"], pixels[visible])
        for k in (10, 30):
            diff = np.concatenate([
                np.linalg.norm(positions[k:] - positions[:-k], axis=2).ravel(),
                np.linalg.norm(positions[:, k:] - positions[:, :-k], axis=2).ravel()
            ])
            values = np.abs(diff[np.isfinite(diff)]-k)
            result["delta"+str(k)] = dict(n=len(values), median=quantile(values), p90=quantile(values,.9))
    return result


def line_residual(h, obs):
    # Distance to a segment is weak along the segment. Report as a secondary
    # measure separately from the errors at true two-axis intersections.
    distances = []
    for kind, pixels in obs.items():
        inside = np.all((pixels >= 0) & (pixels <= SN_RANGE), axis=1)
        if not inside.any():
            continue
        p = warp(h, pixels[inside])
        a, b = SEGMENTS[kind]
        nearest = np.clip(p, np.minimum(a,b), np.maximum(a,b))
        distances.append(float(np.median(np.linalg.norm(p-nearest, axis=1))))
    return quantile(distances)


def score_sn(saved):
    test = []
    for name, game, (lines, pixels, truth) in sn_refs():
        pred = saved[name]
        row = observation(name, pred, len(pixels))
        h = pred["matrix"]
        q = projected(h, pixels, truth)
        opposite = projected(h, pixels, PITCH-truth)
        row.update(**game, fit=q, lines=len(lines), lineError=line_residual(h, lines) if h is not None else None,
                   rotated=opposite["median"] if opposite else None)
        test.append(row)
    if len(test) != len(saved) or len(set(r["image"] for r in test)) != len(test):
        raise ValueError("SN frame coverage")
    return test


def shift(a, b):
    """Board jump for stationary ground points visible in adjacent samples."""
    ha, ma = a
    hb, mb = b
    va, pa = visible_grid(ha)
    vb, pb = visible_grid(hb)
    common = va & vb
    info = dict(count=int(common.sum()), changed=(ma is None) != (mb is None), median=None, p90=None)
    if info["count"] and ma is not None and mb is not None:
        dist = np.linalg.norm(warp(ma,pa[common]) - warp(mb,pb[common]), axis=1)
        info.update(median=quantile(dist), p90=quantile(dist,.9))
    return info


def track(key, names, selected, poses, controls=None):
    scores = []
    # Pair with a cold start on the exact same image numbers. A shared
    # index 0 is essential for initialization but is excluded from all scores.
    for kind in (("continuous", "cold") if controls is not None else ("seeded",)):
        rows, steps = [], []
        prior = None
        for r in selected:
            if not r["i"]:
                continue
            name = names[r["i"]]
            out = controls[name] if kind == "cold" else r
            if r["digest"] != out["digest"]:
                raise ValueError("image mismatch")
            value = grid_score(name, dict(out, sequence=key), poses[name])
            value.update(index=r["i"], t=r["t"])
            rows.append(value)
            transform = poses[name], out["matrix"]
            if prior is not None:
                steps.append(shift(prior,transform))
            prior = transform
        scores.append(dict(kind=kind, rows=rows, steps=steps))
    return scores


def time_series(signature, hashes, cold, refs):
    with zipfile.ZipFile(TS) as z:
        splits = test_sequences(z)
    for fps in (25, 30):
        tests = []
        for i, (key, names) in enumerate(splits.items()):
            marks = None
            for mode in ("auto", "marked"):
                src = CACHE/TAG/"sequences"/f"{i:02}-{fps}-{mode}.json"
                doc = load(src)
                checked(doc,signature,hashes)
                if (doc["key"], doc["assisted"], doc["assumed"], doc["names"], doc["rate"]) != (
                        key, mode == "marked", fps, names, 6):
                    raise ValueError("inconsistent sequence")
                samples = doc["predicted"]
                if [(q["i"],q["t"]) for q in samples] != list(ticks(len(names), 6, fps)):
                    raise ValueError("time index")
                if any(cold[names[q["i"]]]["digest"] != q["digest"] for q in samples):
                    raise ValueError("different image")
                if mode == "auto":
                    methods = track(key,names,samples,refs,cold)
                else:
                    methods.extend(track(key,names,samples,refs))
                    marks = doc["marks"]
            tests.append(dict(key=key,views=methods,initial=marks,unavailable=doc["unavailable"]))
        save(OUT/TAG/f"travel-{fps}.json",dict(assumed=fps,tests=tests))
        print("motion",fps,len(tests),flush=True)


def main(parts):
    signature = revision()
    hashes = {k: r["digest"] for k, r in load(OUT / (TAG+"-inputs.json")).items()}
    for kind in ("sn", "wc", "ts"):
        if kind not in parts and not (kind == "ts" and "sequences" in parts):
            continue
        saved = predictions(kind, signature, hashes)
        if kind == "sn":
            rows = score_sn(saved)
        else:
            labels = dict(world_refs(kind))
            if set(saved) != set(labels):
                raise ValueError("image/reference mismatch")
            rows = [grid_score(n, saved[n], labels[n]) for n in sorted(labels)]
            if kind == "ts" and "sequences" in parts:
                time_series(signature,hashes,saved,labels)
        save(OUT / TAG / f"{kind}.json", dict(kind=kind,rows=rows))
        print(kind, len(rows), "mapped", sum(r["mapped"] for r in rows),
              "in 2m", sum(bool(r["fit"]) and r["fit"]["median"] <= 2 for r in rows), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("parts",nargs="+",choices=(*COLD, "sequences"))
    main(parser.parse_args().parts)

