"""Compare actual detections with player hypotheses from independent actions."""
from __future__ import annotations

from bisect import bisect_left
from collections import Counter
import numpy as np

import panorama_run as app
import panorama_score as score
import panorama_pixels as clock
import panorama_media as media
import pan_actor as actor
import pan_links as link
import pan_nodes as nodes
import pan_lens as lens
import wide_score as wide
from pan_nodes import require

ARMS = ("standard", "detail", "whole", "tiles")
MARKS = ("time", "any", "assigned", "anchored", "box", "player", "consistent")


def next_sample(stamps, frame):
    i = bisect_left(stamps, frame)
    choices = [j for j in (i-1, i) if 0 <= j < len(stamps) and abs(stamps[j]-frame) <= 3]
    return min(choices, key=lambda j: (abs(stamps[j]-frame), stamps[j])) if choices else None


def bundle(meta):
    wide.read(meta, wide.revision())
    coord = clock.read(meta, clock.revision())
    ticks, used, raw = wide.raw(meta)
    out = {}
    for name, mode in app.MODES.items():
        data = app.read(name, meta, app.revision())
        stream = score.samples(data)
        ids = clock.source_ids(meta["n"], mode, coord["clock"]["offset"], len(stream))
        active = [(i, k) for i, k in enumerate(ids) if k > 0]
        stamps = [k for i, k in active]
        require(np.all(np.diff(stamps) > 0), "non-monotone source")
        if name == "standard":
            require(stamps == used, "tile clock differs")
        out[name] = (stamps, [stream[i] for i, k in active])
    for name in ("whole", "tiles"):
        people = [q[name] for q in raw]
        tracks = [[i for i in range(len(frame))] for frame in people]
        out[name] = (used, wide.tracker.samples(meta, people, tracks, ticks))
    return out


def assess(meta, held, edges, positions, truth, samples, transform):
    stamps, rows = samples
    by_time = {}
    counts = Counter()
    result = []
    for q in held:
        event = dict.fromkeys(MARKS, False)
        result.append(event)
        j = next_sample(stamps, q["frame"])
        if j is None:
            continue
        event["time"] = True
        t = stamps[j]
        if j not in by_time:
            found = score.detections(rows[j], meta["width"], meta["height"])
            i, m = score.match(score.overlap(truth[t], found), .5)
            feet = found[:, :2] + found[:, 2:] * [.5, 1.]
            predicted = transform(feet) if len(feet) else np.empty((0, 2))
            require(np.isfinite(predicted).all(), "invalid detection location")
            by_time[j] = (predicted, dict(zip(i.tolist(), m.tolist(), strict=True)))
            counts.update(frames=1, observations=len(predicted), matches=len(i))
        predicted, mapped = by_time[j]
        distances = np.linalg.norm(predicted-q["point"], axis=1)
        event["any"] = bool(np.any(distances <= 3))
        idx = q["lane"]
        if idx is None:
            continue
        event["assigned"] = True
        event["anchored"] = bool(np.linalg.norm(positions[t, idx] - q["point"]) <= 3)
        event["box"] = idx in mapped
        event["player"] = event["box"] and bool(distances[mapped[idx]] <= 3)
        event["consistent"] = event["player"] and event["anchored"]
    z = actor.stages(result, edges, MARKS)
    for rec in (z["rows"], z["pairs"]):
        require(0 <= rec["consistent"] <= rec["player"] <= rec["box"] <= rec["assigned"] <= rec["time"] and
                rec["player"] <= rec["any"] <= rec["time"] and
                rec["consistent"] <= rec["anchored"] <= rec["assigned"], "detector evidence order")
    return dict(**z, **{k: counts[k] for k in ("observations", "matches", "frames")})


def compare(meta, alignment, streams):
    key = meta["seq"]
    field, image = lens.references(meta, link.load(nodes.paths(key)[0]))
    transform = lens.tps(field, image)
    boxes = media.table(meta)
    people = transform(boxes[..., :2] + boxes[..., 2:] * [.5, 1.])
    held, edges, _ = actor.selection(meta, alignment, people)
    data = {name: assess(meta, held, edges, people, boxes, rows, transform) for name, rows in streams.items()}
    for name in ("whole", "tiles"):
        if name in data:
            for unit in ("rows", "pairs"):
                for col in ("time", "assigned", "anchored"):
                    require(data["standard"][unit][col] == data[name][unit][col], "different observations")
    return data

