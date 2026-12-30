"""Inspect only the original test video frames, using zero-based indices."""
from __future__ import annotations
import argparse

import cv2 as cv
import numpy as np

from common import RAW, ROOT
from racket_info import TEST, metadata


def frames(i, ticks, width, focus=None, mark=None):
    src = cv.VideoCapture(str(RAW / "rack" / f"{i:04}.mp4"))
    if not src.isOpened():
        raise ValueError(i)
    keys = set(ticks)
    try:
        for n in range(max(ticks)+1):
            if not src.grab():
                break
            if n not in keys:
                continue
            ok, img = src.retrieve()
            if not ok or img.shape != (1080, 1920, 3):
                raise ValueError("missing image")
            x, y, a, b = focus or (0, 0, 1920, 1080)
            im = cv.resize(img[y:b, x:a], (width, round(width*(b-y)/(a-x))), interpolation=cv.INTER_AREA)
            for color, line in ((0, 3), ((245, 245, 255), 1)):
                cv.putText(im, str(mark or n), (5, 17), 0, .6, color, line, cv.LINE_AA)
            yield im
    finally:
        src.release()


def save(images, cols):
    rows = list(images)
    if not rows:
        raise ValueError("no frames")
    while len(rows) % cols:
        rows.append(np.zeros_like(rows[-1]))
    collage=np.vstack([np.hstack(rows[k:k+cols]) for k in range(0, len(rows), cols)])
    f = ROOT / "inspection" / "racket.jpg"
    f.parent.mkdir(parents=True, exist_ok=True)
    if not cv.imwrite(str(f), collage, [cv.IMWRITE_JPEG_QUALITY, 95]):
        raise ValueError("cannot inspect")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--clip", type=int, choices=TEST)
    cli.add_argument("--ticks", nargs="+", type=int)
    cli.add_argument("--cols", type=int, default=3)
    cli.add_argument("--width", type=int, default=384)
    cli.add_argument("--focus", type=int, nargs=4)
    args = cli.parse_args()
    cv.setNumThreads(1)
    if args.clip:
        save(frames(args.clip, args.ticks or [0], args.width, args.focus), args.cols)
    else:
        info = metadata()
        print([(i, info[i]["n"], round(info[i]["fps"], 3)) for i in TEST])
        save((next(frames(i, [0], args.width, mark=i)) for i in TEST), args.cols)

