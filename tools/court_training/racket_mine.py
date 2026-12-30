"""Find high-scoring background examples only in the RacketVision training split."""

from __future__ import annotations

import argparse
import json
import math
import time
from collections import deque
from pathlib import Path

import cv2 as cv
import numpy as np
import onnxruntime as ort
from racket_data import partitions, read_labels, sample

from courts.racket import peaks, resize


def collect(source, model, output, *, close=False):
    cv.setNumThreads(1)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 3
    opts.inter_op_num_threads = 1
    opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
    net = ort.InferenceSession(str(model), opts, providers=["CPUExecutionProvider"])
    keys = partitions(source)["train"]
    start = time.monotonic()
    total = 0
    output.mkdir(exist_ok=False)
    for n, key in enumerate(keys):
        rng = np.random.default_rng((42516 if close else 834708) + key)
        stem = source / "rack" / f"{key:04}"
        labels = read_labels(stem.with_suffix(".csv"))
        selected = sorted(i for i, (v, _, _) in labels.items() if v and i >= 6)
        if not selected:
            continue
        selected = set(
            map(
                int,
                rng.choice(
                    selected, min(17 if close else 14, len(selected)), replace=False
                ),
            )
        )
        wanted = {i - look for i in selected for look in range(7)}
        rows = []
        cap = cv.VideoCapture(str(stem.with_suffix(".mp4")))
        gray = deque(maxlen=6)
        if not cap.isOpened():
            raise ValueError(stem)
        try:
            with (output / f"{key:04}.u8").open("xb") as raw:
                for i in range(max(selected) + 1):
                    if not cap.grab():
                        raise ValueError((key, i))
                    if i not in wanted:
                        continue
                    ok, img = cap.retrieve()
                    if not ok:
                        raise ValueError((key, i))
                    if i in selected:
                        _, x, y = labels[i]
                        width = int(
                            rng.choice(
                                [1024, 1280, 1280, 1536, 1680]
                                if not close
                                else [960, 1120, 1280, 1280, 1536]
                            )
                        )
                        stride = int(rng.choice([1, 1, 1, 2, 2, 3]))
                        a, b = gray[-stride], gray[-stride * 2]
                        channels = (
                            resize(img, width),
                            resize(a, width),
                            resize(b, width),
                        )
                        offers = peaks(net, channels, (img.shape[1], img.shape[0]))
                        if close:
                            # Keep difficult near-field distractions. Do not label
                            # any patch containing the annotated ball negative.
                            offers.sort(
                                key=lambda r: (
                                    r[2]
                                    + 0.125
                                    * math.exp(-math.hypot(r[0] - x, r[1] - y) / 460)
                                ),
                                reverse=True,
                            )
                        found = []
                        for u, v, q in offers:
                            if q < (0.221 if close else 0.087) or math.hypot(
                                u - x, v - y
                            ) < (121 * img.shape[1] / width if close else 325):
                                continue
                            if any(
                                math.hypot(uu - u, vv - v) < 151 for uu, vv in found
                            ):
                                continue
                            tile, bx, by = sample(img, a, b, u, v, width / img.shape[1])
                            if close:
                                # At the image edge sample() can clamp its origin.
                                px = bx + (x - u) * width / img.shape[1]
                                py = by + (y - v) * width / img.shape[1]
                                if -12 < px < 172 and -12 < py < 172:
                                    continue
                            raw.write(tile.tobytes())
                            rows.append([i, stride, -1, -1])
                            found.append((u, v))
                            if len(found) >= (2 if close else 4):
                                break
                        # Include a matched positive with the same resize and temporal interval.
                        if 0 < x < img.shape[1] and 0 < y < img.shape[0]:
                            tile, u, v = sample(img, a, b, x, y, width / img.shape[1])
                            raw.write(tile.tobytes())
                            rows.append([i, stride, u, v])
                    gray.append(cv.cvtColor(img, cv.COLOR_BGR2GRAY))
        finally:
            cap.release()
        if not rows:
            raise ValueError(key)
        (output / f"{key:04}.json").write_text(json.dumps(rows))
        total += len(rows)
        if n % 10 == 0 or n == len(keys) - 1:
            print(n + 1, key, total, round(time.monotonic() - start, 1), flush=True)


if __name__ == "__main__":
    cmd = argparse.ArgumentParser(description=__doc__)
    cmd.add_argument("source", type=Path)
    cmd.add_argument("model", type=Path)
    cmd.add_argument("output", type=Path)
    cmd.add_argument("--close", action="store_true")
    args = cmd.parse_args()
    collect(args.source, args.model, args.output, close=args.close)
