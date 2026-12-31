"""Prepare small grey clips and the moments an action happened in each.

tennis  labelled clips of OpenSportsLab/soccernetpro-localization-tennis
soccer  SoccerNet game state sequences: boxes drawn by people, stills
basket  TeamTrack side view: boxes drawn by people, videos

Soccer and basketball sources mark where the ball and players are, not when a
pass started. `releases` derives that moment from the boxes with one procedure
per sport. It is a reference made from human boxes, not a human event label.
Run with PYTHONPATH at the MightySports directory.
"""

from __future__ import annotations

import argparse
import itertools
import json
import math
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import cv2 as cv
import numpy as np

from courts import action
from courts.session import resize

SIZE = 256, 144


def save(folder, name, pictures, fps, events, match):
    folder.mkdir(parents=True, exist_ok=True)
    np.save(folder / f"{name}.npy", np.stack(pictures))
    meta = {"fps": fps, "match": match, "events": events}
    (folder / f"{name}.json").write_text(json.dumps(meta))
    return name, len(pictures)


def grey(image):
    if image.ndim == 3:
        image = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
    if image.shape == SIZE[::-1]:
        return image
    return cv.resize(image, SIZE, interpolation=cv.INTER_AREA)


def every_second(path, phase=0):
    source, out, k = cv.VideoCapture(str(path)), [], 0
    try:
        while source.grab():
            if k % 2 == phase:
                ok, image = source.retrieve()
                if ok:
                    out.append(grey(image))
            k += 1
    finally:
        source.release()
    return out


def owners(ball, people, fps, feet):
    """Player holding the ball in every frame, or -1. Boxes are x, y, w, h."""
    count, n = people.shape[:2]
    centre = ball[:, :2] + ball[:, 2:] / 2
    middle = people[:, :, :2] + people[:, :, 2:] / 2
    tall = people[:, :, 3]
    beside = np.abs(centre[:, None, 0] - middle[:, :, 0]) - people[:, :, 2] / 2
    beside = np.maximum(beside, 0) / tall
    level = (centre[:, None, 1] - people[:, :, 1]) / tall  # 0 at the head, 1 at feet
    if feet:
        reach = np.hypot(beside, np.maximum(np.abs(level - 1) - 0.08, 0))
    else:
        outside = np.maximum(-0.1 - level, 0) + np.maximum(level - 1.02, 0)
        reach = np.hypot(beside, outside) + 0.1 * np.abs(level - 0.45)
    k = max(1, round(fps * 0.08))
    va, vb = np.full_like(centre, np.nan), np.full_like(middle, np.nan)
    va[k:-k] = (centre[2 * k :] - centre[: -2 * k]) / (2 * k) * fps
    vb[k:-k] = (middle[2 * k :] - middle[: -2 * k]) / (2 * k) * fps
    apart = np.nan_to_num(np.linalg.norm(va[:, None] - vb, axis=2) / tall, nan=1.5)
    cost = reach * 6 + np.minimum(apart, 8) * (0.22 if feet else 0.16)
    cost = np.minimum(np.where(np.isfinite(cost), cost, 9.0), 9)
    loose = np.full((count, 1), 1.15)
    loose[~np.isfinite(centre[:, 0])] = 0.4
    cost = np.hstack([cost, loose])
    change = np.full((n + 1, n + 1), 3.4)
    np.fill_diagonal(change, 0)
    change[:, n] = change[n, :] = 1.5
    change[n, n] = 0
    total, back = cost[0], np.zeros((count, n + 1), int)
    for t in range(1, count):
        step = total[:, None] + change
        back[t] = step.argmin(0)
        total = step.min(0) + cost[t]
    path = np.zeros(count, int)
    path[-1] = total.argmin()
    for t in range(count - 1, 0, -1):
        path[t - 1] = back[t, path[t]]
    return np.where(path == n, -1, path)


def spells(path):
    out, start = [], 0
    for t in range(1, len(path) + 1):
        if t == len(path) or path[t] != path[start]:
            if path[start] >= 0:
                out.append((int(path[start]), start, t - 1))
            start = t
    return out


def apart(a, b):
    gap = np.hypot(*(a[:2] + a[2:] / 2 - b[:2] - b[2:] / 2))
    return gap / np.nanmean([a[3], b[3]])


def from_hands(ball, people, fps):
    """Last held frame before the ball belongs to somebody else."""
    held = [
        s
        for s in spells(owners(ball, people, fps, False))
        if (s[2] - s[1] + 1) / fps >= 0.12
    ]
    out = []
    for (i, _, end), (j, start, _) in itertools.pairwise(held):
        if i == j or (start - end) / fps > 3:
            continue
        if apart(people[end, i], people[start, j]) > 0.9:
            out.append((end, start, i, j))
    return out


def kicks(ball, people, fps, reach=0.42):
    """Clear changes of ball velocity beside a boot.

    Both sides use the same picture, so a steady camera movement cancels.
    """
    centre = ball[:, :2] + ball[:, 2:] / 2
    count, n = len(centre), max(3, round(fps * 0.2))
    tall = people[:, :, 3]
    foot = people[:, :, :2] + people[:, :, 2:] * [0.5, 0.97]
    axis = np.arange(n + 1) / fps
    axis = axis - axis.mean()

    def slope(a):
        if not np.isfinite(a).all():
            return np.full(2, np.nan)
        return (axis[:, None] * (a - a.mean(0))).sum(0) / (axis**2).sum()

    turn = np.full(count, np.nan)
    for t in range(n, count - n):
        turn[t] = np.hypot(
            *(slope(centre[t : t + n + 1]) - slope(centre[t - n : t + 1]))
        )
    out = []
    for t in range(n, count - n):
        near = turn[max(0, t - 3) : t + 4]
        if not np.isfinite(turn[t]) or turn[t] < np.nanmax(near):
            continue
        beside = np.abs(centre[t, 0] - foot[t, :, 0]) - people[t, :, 2] / 2
        d = np.hypot(np.maximum(beside, 0), np.abs(centre[t, 1] - foot[t, :, 1]))
        d = d / tall[t]
        if not np.isfinite(d).any():
            continue
        i = int(np.nanargmin(d))
        if d[i] < reach and turn[t] / tall[t, i] > 1.5:
            out.append((t, i))
    return out


def from_feet(ball, people, fps):
    marks = kicks(ball, people, fps)
    for i, start, end in spells(owners(ball, people, fps, True)):
        if (end - start + 1) / fps >= 0.2:
            marks += [(start, i), (end, i)]
    marks.sort()
    out = []
    for (t, i), (u, j) in itertools.pairwise(marks):
        if i == j or not 0.12 <= (u - t) / fps <= 3.2:
            continue
        if apart(people[t, i], people[u, j]) > 0.9:
            out.append((t, u, i, j))
    return out


def tennis_clip(job):
    source, folder, item = job
    meta = item["metadata"]
    name, fps = meta["video"], meta["fps_raw"]
    # Alternate the first picture so both halves of the frames are used.
    phase = sum(map(ord, name)) % 2
    pictures = every_second(source / f"{name}.mp4", phase)
    if len(pictures) < 20:
        return name, 0
    events = [
        (e["label"], (float(e["position_ms"]) / 1000 * fps - phase) / 2)
        for e in item["events"]
    ]
    return save(folder, name, pictures, fps / 2, events, meta["base_video"])


def tennis(args):
    items = json.loads((args.source / f"{args.split}.json").read_text())["data"]
    if args.each:
        # The same number from every match, spread over its rallies.
        matches = {}
        for item in items:
            matches.setdefault(item["metadata"]["base_video"], []).append(item)
        items = [
            x
            for rows in matches.values()
            for x in sorted(rows, key=lambda i: i["id"])[
                :: max(1, len(rows) // args.each)
            ][: args.each]
        ]
    clips = args.source / "clips" / args.split
    return tennis_clip, [(clips, args.output, i) for i in items]


def soccer_clip(job):
    folder, output = job
    labels = json.loads((folder / "Labels-GameState.json").read_text())
    count = int(labels["info"]["seq_length"])
    index = {i["image_id"]: int(i["file_name"][:-4]) - 1 for i in labels["images"]}
    ball, people = np.full((count, 4), np.nan), {}
    for a in labels["annotations"]:
        box, kind = a.get("bbox_image"), a.get("category_id")
        if not box or kind not in (1, 2, 4):
            continue
        row = [box[k] for k in "xywh"]
        if kind == 4:
            ball[index[a["image_id"]]] = row
        else:
            track = people.setdefault(a["track_id"], np.full((count, 4), np.nan))
            track[index[a["image_id"]]] = row
    found = from_feet(ball, np.stack([people[i] for i in sorted(people)], 1), 25)
    stills = sorted((folder / "img1").glob("*.jpg"))[::2]
    pictures = [grey(cv.imread(str(p), cv.IMREAD_REDUCED_GRAYSCALE_4)) for p in stills]
    events = [("release", t / 2) for t, *_ in found]
    game = labels["info"]["game_id"]
    return save(output, folder.name, pictures, 12.5, events, game)


def soccer(args):
    folders = sorted((args.source / args.split).glob("SNGS-*"))
    return soccer_clip, [(f, args.output) for f in folders]


def basket_labels(source, name, fps):
    """Boxes of people and the ball per frame, and the passes derived from them."""
    import duckdb

    boxes = duckdb.sql(
        "select frame, track_id, x, y, w, h from "
        f"'{source / 'annotations' / 'boxes.parquet'}' where sequence = $1",
        params=[name],
    ).fetchnumpy()
    ids = sorted(set(boxes["track_id"]))
    area = boxes["w"] * boxes["h"]
    ball = min(ids, key=lambda i: np.median(area[boxes["track_id"] == i]))
    order = {i: k for k, i in enumerate([*(i for i in ids if i != ball), ball])}
    grid = np.full((int(boxes["frame"].max()) + 1, len(ids), 4), np.nan)
    row = np.stack([boxes[k] for k in "xywh"], 1)
    grid[boxes["frame"], [order[i] for i in boxes["track_id"]]] = row
    grid[grid[:, :, 2] <= 0] = np.nan
    ball, people = grid[:, -1], grid[:, :-1]
    return ball, people, from_hands(ball, people, fps)


def basket_clip(job):
    source, output, name, fps = job
    *_, found = basket_labels(source, name, fps)
    pictures = every_second(source / "videos" / f"{name}.mp4")
    events = [("release", t / 2) for t, *_ in found]
    return save(output, name, pictures, fps / 2, events, "teamtrack")


def taken(count, fps, rate, start):
    """Frames that a file analysis at this rate would read."""
    out, due = [], start
    for i in range(count):
        if i / fps >= due - 1e-6:
            due = (math.floor((i / fps - start) * rate + 1e-6) + 1) / rate + start
            out.append(i)
    return out


def follow_clip(job):
    """Pictures around the ball at several uneven speeds, cut by the app's reader.

    The labelled ball is dropped, nudged and sometimes misplaced, as a detector
    would do it.
    """
    source, output, name, fps, copies = job
    ball, people, found = basket_labels(source, name, fps)
    count, r = len(ball), np.random.default_rng(sum(map(ord, name)))
    watches, plans = [], []
    for k in range(copies):
        rate = r.uniform(8.5, 13) if k else 10
        frames = taken(count, fps, rate, r.uniform(0, 0.1))
        plans.append((frames, r.uniform(0.05, 0.3)))
        watches.append(action.Release())
    pictures = [[] for _ in plans]
    video = cv.VideoCapture(str(source / "videos" / f"{name}.mp4"))
    for i in range(count):
        if not video.grab():
            break
        if not any(i in frames for frames, _ in plans):
            continue
        image = resize(video.retrieve()[1], "auto")
        h, w = image.shape[:2]
        scale = np.array((w, h)) / (video.get(3), video.get(4))
        boxes = [thing(b, scale) for b in people[i] if np.isfinite(b[0])]
        for (frames, missing), watch, out in zip(plans, watches, pictures, strict=True):
            if i not in frames:
                continue
            seen = None
            if np.isfinite(ball[i, 0]) and r.random() >= missing:
                seen = thing(ball[i], scale).box
                nudge = r.normal(0, (0.003 * w, 0.005 * h))
                seen.center = tuple(seen.center + nudge)
            if boxes and r.random() < 0.015:
                middle = np.median([p.box.center for p in boxes], 0)
                wrong = middle + r.normal(0, (0.12 * w, 0.05 * h))
                seen = SimpleNamespace(center=tuple(wrong))
            part = watch.look(image, i / fps, None, boxes, seen)
            out.append(action.small(image if part is None else part))
    for k, ((frames, _), out) in enumerate(zip(plans, pictures, strict=True)):
        order = np.arange(len(frames))
        events = [("release", float(np.interp(t, frames, order))) for t, *_ in found]
        pace = fps / float(np.median(np.diff(frames)))
        save(output, f"{name}-{k}", out, pace, events, "teamtrack")
    return name, sum(map(len, pictures))


def thing(box, scale):
    x, y, w, h = np.array(box) * (*scale, *scale)
    return SimpleNamespace(box=SimpleNamespace(height=h, center=(x + w / 2, y + h / 2)))


def basket_rows(source, split):
    import duckdb

    return duckdb.sql(
        f"select p.sequence, s.fps from '{source / 'splits.parquet'}' p "
        f"join '{source / 'sequences.parquet'}' s using (sequence) "
        "where p.split = $1 and p.sequence like 'Q%side%' order by 1",
        params=[split],
    ).fetchall()


def basket(args):
    rows = basket_rows(args.source, args.split)
    if args.follow:
        copies = args.follow
        return follow_clip, [(args.source, args.output, *r, copies) for r in rows]
    return basket_clip, [(args.source, args.output, *r) for r in rows]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sport", choices=("tennis", "soccer", "basket"))
    parser.add_argument("source", type=Path)
    parser.add_argument("split")
    parser.add_argument("output", type=Path)
    parser.add_argument("--each", type=int, help="tennis clips per match")
    parser.add_argument(
        "--follow", type=int, help="basketball: copies cut around the ball"
    )
    parser.add_argument("--workers", type=int, default=3)
    args = parser.parse_args()
    if args.output.exists() and any(args.output.iterdir()):
        raise SystemExit("빈 출력 폴더를 지정하세요.")
    cv.setNumThreads(1)
    job, jobs = {"tennis": tennis, "soccer": soccer, "basket": basket}[args.sport](args)
    with ProcessPoolExecutor(args.workers) as pool:
        done = list(pool.map(job, jobs, chunksize=4))
    print(
        len(done),
        "clips",
        sum(n for _, n in done),
        "pictures",
        sum(n == 0 for _, n in done),
        "too short",
    )


if __name__ == "__main__":
    main()
