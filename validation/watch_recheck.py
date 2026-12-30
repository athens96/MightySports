"""Repeat a measured opening interval without reusing predicted observations."""

import argparse
import hashlib
import json
import math
from collections import Counter
from pathlib import Path


def same_source(full, partial):
    if (
        not 0 < partial["end"] <= full["end"]
        or full["start"] != 0
        or {**partial, "end": full["end"]} != full
    ):
        raise ValueError("comparison needs the same input and analysis settings")


def sample(frames, trace, hz, ticks):
    if not 0 < ticks <= len(frames) or hz <= 0:
        raise ValueError("invalid interval")
    ages = []
    start = gaps = longest = current = intervals = limited = 0
    reasons = Counter()
    last = -1
    for packet in trace:
        n = packet["size"]
        wall = packet["wall"]
        if (
            not start <= n <= len(frames)
            or not math.isfinite(wall)
            or wall < last
            or (n and (packet["at"] != frames[n - 1]["t"] or wall < packet["at"]))
        ):
            raise ValueError("different publication time or frame count")
        last = wall
        for i in range(start, min(n, ticks)):
            f = frames[i]
            if abs(f["t"] - i / hz) > 0.0001:
                raise ValueError("wrong frame grid")
            if f["state"] == "gap":
                gaps += 1
                intervals += current == 0
                current += 1
                longest = max(longest, current)
                continue
            limited += bool(f.get("limited"))
            reasons.update(f.get("limited", []))
            current = 0
            ages.append(wall - f["t"])
        start = n
        if n >= ticks:
            break
    if start < ticks or not ages:
        raise ValueError("incomplete delivery trace")
    ages.sort()

    def pct(p):
        return round(ages[math.ceil(len(ages) * p) - 1], 4)

    return {
        "frames": ticks,
        "gaps": gaps,
        "intervals": intervals,
        "maxGapSeconds": longest / hz,
        "limited": limited,
        "reduced": reasons,
        "age": {"n": len(ages), "p50": pct(0.5), "p95": pct(0.95), "max": pct(1)},
    }


def profile(folder, ticks):
    raw = (folder / "output.json").read_bytes()
    result = json.loads(raw)
    summary = json.loads((folder / "run.json").read_bytes())
    digest = hashlib.sha256(raw).hexdigest()
    journal = (folder / "delivery.ndjson").read_bytes()
    if (
        not summary["complete"]
        or not summary["stableFrames"]
        or digest != summary["sha256"]
        or summary["frames"] != len(result["frames"])
        or len(journal.splitlines()) != summary["deliveries"]
    ):
        raise ValueError("delivery verification failed")

    def window(n):
        return sample(
            result["frames"], map(json.loads, journal.splitlines()), result["fps"], n
        )

    all_rows = window(len(result["frames"]))
    if (
        all_rows["gaps"] != summary["stream"]["gaps"]
        or all_rows["limited"] != summary["stream"]["limited"]
    ):
        raise ValueError("different live observations")
    return {
        "record": digest,
        "journal": hashlib.sha256(journal).hexdigest(),
        "all": all_rows,
        "opening": window(ticks),
    }


def compare(baseline, repeated, standard=None):
    full, repeat = (
        json.loads((p / "inputs.json").read_bytes()) for p in (baseline, repeated)
    )
    same_source(full, repeat)
    ticks = round(repeat["end"] * repeat["fps"])
    results = {
        "source": full["video"],
        "hz": full["fps"],
        "end": repeat["end"],
        "first": profile(baseline, ticks),
        "again": profile(repeated, ticks),
    }
    if results["again"]["opening"] != results["again"]["all"]:
        raise ValueError("unexpected repeat duration")
    if standard is not None:
        meta = json.loads((standard / "inputs.json").read_bytes())
        if (
            meta["video"] != full["video"]
            or meta["start"] != full["start"]
            or meta["end"] != full["end"]
            or meta["fps"] != 6
        ):
            raise ValueError("inconsistent standard run")
        results["standard"] = profile(standard, round(meta["fps"] * repeat["end"]))
    return results


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("baseline", type=Path)
    cli.add_argument("repeated", type=Path)
    cli.add_argument("out", type=Path)
    cli.add_argument("--standard", type=Path)
    opt = cli.parse_args()
    report = compare(opt.baseline, opt.repeated, opt.standard)
    with opt.out.open("x", encoding="utf8") as f:
        print(json.dumps(report, sort_keys=True, indent=2, allow_nan=False), file=f)
