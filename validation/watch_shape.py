"""Run local SoccerTrack videos and score only after saving the displayed cues.

The metric is screen motion supporting the commentary. It is not player
recognition accuracy, calibrated field position or the coach's intent.
"""

import argparse
import hashlib
import json
import subprocess
from collections import Counter
from pathlib import Path

import numpy as np
from common import HERE, SOCCER, STUDIO, file_hash, load, save
from scipy.optimize import linear_sum_assignment


def match_players(people, boxes):
    valid = np.isfinite(boxes).all(axis=1) & (boxes[:, :2] >= 0).all(axis=1) & (boxes[:, 2:] > 0).all(axis=1)
    index = np.flatnonzero(valid)
    truth = boxes[valid]
    score = Counter(predictions=len(people), refs=len(truth))
    if not people or len(truth) == 0:
        return {}, score
    pred = np.array([p[3:7] for p in people], float)
    start = truth[:, :2]
    stop = start + truth[:, 2:]
    intersection = np.minimum(pred[:, None, 2:], stop) - np.maximum(pred[:, None, :2], start)
    area = np.maximum(0, intersection).prod(axis=2)
    union = truth[:, 2:].prod(axis=1) + (pred[:, 2:] - pred[:, :2]).prod(axis=1)[:, None] - area
    iou = area / np.maximum(1e-9, union)
    # A tight bounding box and the centre used for the mini-map are separate tests.
    ii, jj = linear_sum_assignment(np.where(iou >= 0.5, 1 - iou, 100))
    score["overlap"] = int(np.count_nonzero(iou[ii, jj] >= 0.5))

    centers = (pred[:, :2] + pred[:, 2:]) / 2
    normalized = np.abs(centers[:, None, :] - (start + stop) / 2) / truth[:, 2:]
    delta = normalized.max(axis=2)
    rows, cols = linear_sum_assignment(np.where(delta <= 0.5, delta, 100))
    mapped = {people[i][0]: int(index[j]) for i, j in zip(rows, cols, strict=True) if delta[i, j] <= 0.5}
    score["inside"] = len(mapped)
    return mapped, score


def trajectory(cue, mappings, first, last):
    """Check all identities throughout the reported window, not just its endpoints."""
    if not mappings:
        return 0, False
    keys = []
    for player in cue["ids"]:
        key = mappings[0].get(player)
        if key is not None and all(m.get(player) == key for m in mappings):
            keys.append(key)
    n = len(keys)
    if n < 4 or n != len(cue["ids"]):
        return n, False
    axis = cue["axis"]
    before = first[keys, axis]
    after = last[keys, axis]
    if cue["kind"] == "shift":
        delta = cue["sign"] * (after - before)
        return n, bool((delta >= 6).sum() >= 0.7 * n and np.median(delta) >= 8)
    return n, bool(cue["sign"] * (np.ptp(after) - np.ptp(before)) >= 15)


def evaluate(record, refs, times, cues):
    frames = record["frames"]
    fps = record["fps"]
    info = record["info"]
    scale = np.array([info["sampleWidth"] / info["width"], info["sampleHeight"] / info["height"]])
    if info["sampleWidth"] != 1280:
        raise ValueError("the screen-distance test is defined at width 1280")
    steps = np.searchsorted(times * fps, np.arange(len(frames)) * 1_000_000, side="right") - 1
    if steps.min() < 0 or steps.max() >= len(refs) or len(set(steps)) != len(steps):
        raise ValueError("missing or duplicate video times")
    boxes = refs[steps, :22] * np.tile(scale, 2)
    centers = boxes[:, :, :2] + boxes[:, :, 2:] / 2
    mapped = []
    labels = Counter()
    stats = Counter(clips=1, frames=len(frames), events=len(record["events"]))
    for i, frame in enumerate(frames):
        if abs(frame["t"] - i / fps) > 0.0001:
            raise ValueError("unexpected sampling time")
        actors = frame["p"]
        stats["mapped"] += int(frame["map"])
        stats["overhead"] += int(frame.get("overhead", False))
        stats["possession"] += frame["owner"] is not None
        stats["balls"] += int(bool(frame["b"]))
        current, local = match_players(actors, boxes[i])
        stats.update(local)
        for track, side, *_ in actors:
            if side in ("H", "A"):
                stats["assigned"] += 1
                if track in current:
                    labels[side, int(current[track] >= 11)] += 1
            if mapped and track in current and track in mapped[-1]:
                stats["links"] += 1
                stats["consistent"] += mapped[-1][track] == current[track]
        mapped.append(current)
    first_team = max((0, 1), key=lambda team: labels["H", team] + labels["A", 1 - team])
    stats["team_compared"] = sum(labels.values())
    stats["team_agree"] = labels["H", first_team] + labels["A", 1 - first_team]
    for cue in cues:
        a = round(cue["start"] * fps)
        b = round(cue["end"] * fps)
        if not 0 <= a < b < len(frames) or cue["shown"] < cue["end"]:
            raise ValueError("cue does not match observed samples")
        if not all(f.get("overhead") and f["scene"] == cue["scene"] for f in frames[a : b + 1]):
            raise ValueError("unrelated cameras in the same observation")
        count, correct = trajectory(cue, mapped[a : b + 1], centers[a], centers[b])
        stats["cues"] += 1
        stats["actors"] += len(cue["ids"])
        stats["actors_complete"] += count
        complete = count == len(cue["ids"])
        stats["fully_tracked"] += complete
        stats["direction"] += correct
        side = first_team if cue["side"] == "H" else 1 - first_team
        group = complete and all(int(mapped[a][p] >= 11) == side for p in cue["ids"])
        stats["direction_and_team"] += correct and group
        stats[cue["kind"] + "_total"] += 1
        stats[cue["kind"] + "_confirmed"] += correct and group
    return stats


def revision():
    sources = [
        HERE / "watch_shape.py",
        HERE / "watch_shape.mjs",
        STUDIO / "web/watch.mjs",
        STUDIO / "tools/watch-audit.mjs",
        *sorted((SOCCER / "src/football").glob("*.py")),
        *sorted((SOCCER / "web").glob("*.mjs")),
    ]
    return hashlib.sha256("".join(map(file_hash, sources)).encode()).hexdigest()


def read_videos(folder, splits):
    import aerial_run
    import cv2 as cv

    from football.analysis import run
    from football.net import Vision

    folder.mkdir(parents=True, exist_ok=False)
    cv.setNumThreads(1)
    model = Vision("standard", cpu=True)
    for row in aerial_run.sources():
        if row["camera"] != "top_view" or row["split"] not in splits:
            continue
        result = run(aerial_run.check_file(row), {"mode": "standard", "ocr": False}, vision=model)
        if not result["complete"] or result["fps"] != 6:
            raise ValueError(row["seq"])
        save(folder / (row["seq"] + ".json"), {**row, "result": result})
        print(row["split"], row["seq"], len(result["frames"]), flush=True)


def score(folder):
    raw = subprocess.run(
        ["node", HERE / "watch_shape.mjs", folder], capture_output=True, check=False, text=True
    )
    if raw.returncode:
        raise ValueError(raw.stderr)
    first = [json.loads(x) for x in raw.stdout.splitlines()]
    if not first:
        raise ValueError("no top-view clips")
    from aerial_reference import matrices

    totals = {}
    parts = {}
    for line in first:
        name = line["seq"]
        doc = load(folder / (name + ".json"))
        refs, times = matrices(doc)
        local = evaluate(doc["result"], refs, times, line["cues"])
        local.update(displayed=line["displayed"], brief=line["brief"], invalid=line["invalid"])
        split = doc["split"]
        totals.setdefault(split, Counter()).update(local)
        parts[name] = {"digest": doc["digest"], "split": split, "metrics": local}
    return {"groups": totals, "clips": parts}


def cli():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--splits", nargs="+", choices=["train", "val", "test"], default=["val", "test"])
    parser.add_argument("--predictions", type=Path, help="score previously saved local records")
    options = parser.parse_args()
    out = options.destination
    out.mkdir(parents=True, exist_ok=False)
    start = revision()
    folder = options.predictions
    if not folder:
        folder = out / "records"
        read_videos(folder, options.splits)
    results = score(folder)
    if revision() != start:
        raise ValueError("source changed during audit")
    save(out / "summary.json", {"revision": start, **results})
    print(json.dumps(results["groups"]))


if __name__ == "__main__":
    cli()
