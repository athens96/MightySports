"""Re-run the first side-view model on training frames and save the false alarms."""

from __future__ import annotations

import argparse
import collections
import json
import math
import time
from pathlib import Path

import cv2 as cv
import numpy as np
import onnxruntime as rt

if __package__:
    from .basket_data import frames, inputs, stills, videos
else:
    from basket_data import frames, inputs, stills, videos


def team(samples):
    for name, src, rows in samples:
        labels = {idx: [x, y, w, h] for idx, k, x, y, w, h in rows if k == 10}
        for i, image in frames(src, labels, 13, 1):
            yield f"{name}-{i}", image, labels[i]


def indoor(archive):
    for r, image, ball, _ in stills(archive):
        yield r["file_name"], image, ball or [-900, -900, 0, 0]


def session(model):
    opt = rt.SessionOptions()
    opt.intra_op_num_threads = 3
    opt.inter_op_num_threads = 1
    opt.add_session_config_entry("session.intra_op.allow_spinning", "0")
    opt.graph_optimization_level = rt.GraphOptimizationLevel.ORT_ENABLE_ALL
    return rt.InferenceSession(
        str(model), sess_options=opt, providers=["CPUExecutionProvider"]
    )


def read_patches(model, im, size):
    h, w = im.shape[:2]
    nw = round(w * size / 8) * 8
    nh = round(h * size / 8) * 8
    blob = cv.dnn.blobFromImage(
        cv.resize(
            im, (nw, nh), interpolation=cv.INTER_AREA if size < 1.0 else cv.INTER_LINEAR
        ),
        1 / 127.5,
        (nw, nh),
        (127.5, 127.5, 127.5),
    )
    heat, _ = model.run(None, {"image": blob})[0][0]
    ys, xs = np.where(
        (cv.dilate(heat, np.ones((5, 5), np.uint8)) == heat) & (heat > -3.5)
    )
    if len(ys) == 0:
        return []
    order = np.argsort(-heat[ys, xs])[:20]
    a = []
    for i in order:
        x, y = xs[i], ys[i]
        px, py = 4 * x + 2, 4 * y + 2
        # Local, logit-weighted sub-cell refinement.
        if x and y and x + 1 < heat.shape[1] and y + 1 < heat.shape[0]:
            p = heat[y - 1 : y + 2, x - 1 : x + 2]
            weights = np.exp((p - p.max()) * 1.35)
            weights /= weights.sum()
            px += 4 * (weights[:, 2].sum() - weights[:, 0].sum())
            py += 4 * (weights[2, :].sum() - weights[0, :].sum())
        score = 1 / (1 + math.exp(-float(heat[y, x])))
        a.append([score, float(px * w / nw), float(py * h / nh)])
    return a


def mine(source, cases, scale, model, out, rng):
    j = -1
    meta = []
    guess = collections.Counter()
    start = time.monotonic()
    with (out / (source + ".u8")).open("xb") as outp:
        for j, (key, image, b) in enumerate(cases):
            x, y, w, h = b
            px = x + 0.5 * w
            py = y + 0.5 * h
            s = scale[rng.integers(len(scale))]
            offers = read_patches(model, image, s)
            n = 0
            if w > 0:
                guess["gt"] += 1
                if (
                    offers
                    and abs(offers[0][1] - px) <= w * 0.5
                    and abs(offers[0][2] - py) <= h * 0.5
                ):
                    guess["ok"] += 1
            occupied = []
            for score, u, v in offers:
                if score < 0.18 or n >= 4:
                    break
                if math.hypot(u - px, v - py) < max(w, h) * 1.5:
                    continue
                side = int(224 / s * rng.uniform(0.78, 1.08))
                if any(math.dist((u, v), center) < side * 0.35 for center in occupied):
                    continue
                a = int(u - rng.uniform(0.35, 0.65) * side)
                c = int(v - rng.uniform(0.35, 0.65) * side)
                # Skip any crop that includes the annotated ball.
                s0 = 224.0 / side
                p = ((px - a) * s0, (py - c) * s0)
                if -8 < p[0] < 232 and -8 < p[1] < 232:
                    continue
                tile = cv.warpAffine(
                    image,
                    np.array([[s0, 0, -s0 * a], [0, s0, -s0 * c]], float),
                    (224, 224),
                    borderMode=cv.BORDER_REPLICATE,
                )
                meta.append([key, -200.0, -200.0, 0.0])
                outp.write(tile.tobytes())
                occupied.append((u, v))
                n += 1
                guess["neg"] += 1
            if j % 120 == 0:
                print(
                    source,
                    key,
                    j,
                    dict(guess),
                    round(time.monotonic() - start, 1),
                    flush=True,
                )
        (out / (source + ".json")).write_text(json.dumps(meta))
    print(source, j + 1, dict(guess), round(time.monotonic() - start, 1), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="First-stage ONNX")
    inputs(parser)
    args = parser.parse_args()
    if not args.ebard:
        parser.error("Use --ebard for side")
    cv.setNumThreads(1)
    args.output.mkdir(exist_ok=False)
    rng = np.random.default_rng(8343)
    model = session(args.model)
    clips = videos(args.catalog, args.media, "side")
    mine(
        "ebard",
        indoor(args.ebard),
        [0.33, 0.4, 0.5, 0.6, 0.67],
        model,
        args.output,
        rng,
    )
    mine("TeamTrack", team(clips), [0.31, 0.375, 0.44, 0.5], model, args.output, rng)
