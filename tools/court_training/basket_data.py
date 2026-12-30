"""Build 224px basketball training tiles from a pinned local data checkout.

Only the official training partition is read. Preparing the top camera
requires TeamTrack only. The side view also needs the E-BARD COCO archive.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from collections import defaultdict
from pathlib import Path
from zipfile import ZipFile

import cv2 as cv
import numpy as np

# Order matters because successive clips share one augmentation RNG.
CLIPS = {
    "side": [
        "Q1_side_180-210",
        "Q1_side_60-90",
        "Q2_side_0-30",
        "Q2_side_120-150",
        "Q2_side_240-270",
        "Q2_side_300-330",
        "Q2_side_420-450",
        "Q2_side_480-510",
        "Q4_side_0-30",
        "Q4_side_120-150",
        "Q4_side_210-240",
    ],
    "top": [
        "Q1_top_0-30",
        "Q1_top_120-150",
        "Q1_top_180-210",
        "Q1_top_30-60",
        "Q2_top_0-30",
        "Q2_top_120-150",
        "Q2_top_240-270",
        "Q2_top_300-330",
        "Q2_top_420-450",
        "Q2_top_480-510",
        "Q2_top_510-540",
        "Q2_top_60-90",
        "Q4_top_0-30",
        "Q4_top_120-150",
        "Q4_top_210-240",
    ],
}
INDEX = {
    "splits.parquet": "563423a6f3a1b91d508750dbfd83b9da29a9d418a1acf67e8c5bb09003fa4835",
    "videos/index.parquet": "df8c4fcbc2121877632cd88fae4068d2c79860747d1d4cc7faedc34a82323949",
    "annotations/boxes.parquet": "5c5590c1b37c2e36f580dd693f4e131d0e38e358c673fb14e1a252e7dfd7d885",
}
EBARD = "4b0a5ef8fd25565714e6b36a7020bc68b1cc2765afdc82a3b3d7a099e5c2ab81"


def check(path, sha, size=None):
    if size is not None and path.stat().st_size != size:
        raise ValueError(f"Size mismatch for {path}")
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != sha:
            raise ValueError(f"Digest mismatch for {path}")


def training_row(name, hits):
    if len(hits) != 1:
        raise ValueError(f"Missing or duplicate split for {name}")
    part, start, stop, length, size, digest = hits[0]
    if part != "train" or start != 0 or length != stop or length <= 0:
        raise ValueError(f"Expected a full official training clip for {name}")
    return size, digest


def videos(catalog, media, view):
    import duckdb

    for path, sha in INDEX.items():
        check(catalog / path, sha)
    with duckdb.connect(config={"threads": 1}) as db:
        for path, table in zip(INDEX, ("splits", "media", "boxes"), strict=True):
            db.from_parquet(str(catalog / path)).create_view(table)
        for name in CLIPS[view]:
            hits = db.execute(
                """select split,start_frame,end_frame,num_frames,size,sha256
            from splits join media using(sequence) where official and sequence=?""",
                [name],
            ).fetchall()
            size, digest = training_row(name, hits)
            src = (media or catalog / "videos") / (name + ".mp4")
            check(src, digest, size)
            rows = db.execute(
                """select frame,track_id,x,y,w,h from boxes where sequence=?
                            order by frame,track_id""",
                [name],
            ).fetchall()
            yield name, src, rows


def frames(src, labels, step, phase=0):
    stream = cv.VideoCapture(str(src))
    try:
        if not stream.isOpened():
            raise ValueError(f"Cannot open {src}")
        i = 0
        while stream.grab():
            if i % step == phase and i in labels:
                ok, image = stream.retrieve()
                if not ok or image.shape != (2160, 3840, 3):
                    raise ValueError(f"Invalid {src} frame {i}")
                yield i, image
            i += 1
    finally:
        stream.release()


def stills(archive):
    check(archive, EBARD)
    with ZipFile(archive) as z:
        d = json.loads(z.read("coco/annotations/instances_train.json"))
        if d["categories"][0]["name"] != "basketball":
            raise ValueError("Unexpected COCO labels")
        table = defaultdict(list)
        for r in d["annotations"]:
            table[r["image_id"]].append((r["category_id"], r["bbox"]))
        for r in d["images"]:
            balls = [b for k, b in table[r["id"]] if k == 0]
            people = [b for k, b in table[r["id"]] if k in (2, 3)]
            if len(balls) > 1:
                continue
            image = cv.imdecode(
                np.frombuffer(z.read("coco/train/" + r["file_name"]), dtype=np.uint8), 1
            )
            yield r, image, balls[0] if balls else None, people


def brief(img, s, q, people, meta, sink, rng, video=True):
    h, w = img.shape[:2]
    boxes = []
    if not people:
        return
    targets = [("ball", s)] if s else []
    targets.extend([("other", rng.choice(people)), ("other", rng.choice(people))])
    for typ, b in targets:
        x, y, bw, bh = b
        x += bw * 0.5
        y += bh * (0.5 if typ == "ball" else rng.choice([0.03, 0.33, 0.77, 1.0]))
        side = int(rng.uniform(330, 546)) if video else int(rng.uniform(280, 620))
        if typ != "ball" and rng.random() < 0.18:
            x, y = rng.uniform(0, w), rng.uniform(0, h)
        a = int(np.clip(x - side * rng.uniform(0.26, 0.74), 0, w - side))
        c = int(np.clip(y - side * rng.uniform(0.26, 0.74), 0, h - side))
        key = (a, c, side)
        if key in boxes:
            continue
        boxes.append(key)
        patch = img[c : c + side, a : a + side]
        size = 224
        pix = cv.resize(patch, (size, size), interpolation=cv.INTER_AREA)
        if rng.random() < 0.48:
            pix = cv.imdecode(
                cv.imencode(".jpg", pix, [1, int(rng.integers(70, 96))])[1], 1
            )
        info = [-300.0, -300.0, 0.0]
        if s:
            sx, sy, sw, sh = s
            u, v = (sx + sw * 0.5 - a) * size / side, (sy + sh * 0.5 - c) * size / side
            if -4 < u < size + 4 and -4 < v < size + 4:
                info = [u, v, math.sqrt(sw * sh) * size / side]
        meta.append([q, *info])
        sink.write(pix.tobytes())


def sideline(clips, archive, output):
    rng = np.random.default_rng(1478)
    for name, src, rows in clips:
        table = defaultdict(dict)
        for i, k, *bbox in rows:
            if min(bbox[2:]) > 1:
                table[i][k] = bbox
        meta = []
        with (output / (name + ".u8")).open("xb") as sink:
            for i, image in frames(src, table, 2):
                m = table[i]
                s = m.get(10)
                if s is not None and max(s[2:]) >= 125:
                    raise ValueError((name, i, s))
                people = [b for k, b in m.items() if k != 10 and b[3] > 50]
                if len(people) > 1:
                    brief(image, s, i, people, meta, sink, rng)
        (output / (name + ".json")).write_text(json.dumps(meta))
        print(name, len(meta), flush=True)
    meta = []
    with (output / "ebard.u8").open("xb") as sink:
        for r, image, ball, people in stills(archive):
            if people:
                brief(image, ball, r["id"], people, meta, sink, rng, False)
    (output / "ebard.json").write_text(json.dumps(meta))
    print("ebard", len(meta), flush=True)


def overhead(clips, output):
    rng = np.random.default_rng(95833)
    for name, src, rows in clips:
        by = defaultdict(list)
        for n, k, x, y, w, h in rows:
            # The mirror labels all tracks as persons. 10 is the ball in the source CSV.
            if not 0 <= k <= 10:
                raise ValueError(k)
            if min(w, h) > 2:
                by[n].append((k, x + w * 0.5, y + h * 0.5, w, h))
        selected = []
        step = 4
        phase = int(rng.integers(step))
        with (output / (name + ".u8")).open("xb") as sink:
            for n, im in frames(src, by, step, phase):
                H, W = im.shape[:2]
                labels = np.array(by[n])
                centers = labels[:, 1:3]
                people = centers[labels[:, 0] != 10]
                if len(people) < 5:
                    continue
                # Two ball windows, four player windows and random background.
                points = (
                    [*centers[labels[:, 0] == 10]] * 2
                    + list(people[rng.choice(len(people), 4, replace=False)])
                    + list(rng.random((2, 2)) * [W, H])
                )
                for p in points:
                    side = int(min(H, W) * rng.uniform(0.203, 0.344))
                    origin = np.clip(
                        p - side * rng.uniform(0.25, 0.75, 2), 0, [W - side, H - side]
                    ).astype(int)
                    x, y = origin
                    crop = cv.resize(
                        im[y : y + side, x : x + side],
                        (224, 224),
                        interpolation=cv.INTER_AREA,
                    )
                    if rng.random() < 0.46:
                        jpg = cv.imencode(".jpg", crop, [1, int(rng.integers(64, 95))])[
                            1
                        ]
                        crop = cv.imdecode(jpg, cv.IMREAD_COLOR)
                    coords = labels.copy()
                    coords[:, 1:3] -= origin
                    coords[:, 1:] *= 224 / side
                    keep = np.all(
                        (coords[:, 1:3] >= -4) & (coords[:, 1:3] <= 228), axis=1
                    )
                    crop.tofile(sink)
                    selected.append([n, coords[keep].tolist()])
        print(name, len(selected), flush=True)
        (output / (name + ".json")).write_text(
            json.dumps(selected, separators=(",", ":"))
        )


def inputs(parser):
    parser.add_argument(
        "catalog", type=Path, help="TeamTrack root with pinned Parquet files"
    )
    parser.add_argument("output", type=Path, help="New patch directory")
    parser.add_argument("--media", type=Path, help="Override the catalog/videos folder")
    parser.add_argument("--ebard", type=Path, help="E-BARD all.zip (required for side)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("view", choices=CLIPS)
    inputs(parser)
    args = parser.parse_args()
    if args.view == "side" and not args.ebard:
        parser.error("Use --ebard for side")
    cv.setNumThreads(1)
    args.output.mkdir(exist_ok=False)
    clips = videos(args.catalog, args.media, args.view)
    if args.view == "side":
        sideline(clips, args.ebard, args.output)
    else:
        overhead(clips, args.output)
