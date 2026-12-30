"""Freeze the top specialist ball location for every Infactory image.

Call the same Vision.ball_candidates path on every frame before comparing
against Pipeline.observe. These predictions are diagnostic, never substituted
for the normal application measurements.
"""
from __future__ import annotations

from pathlib import Path
import time

import cv2 as cv
import numpy as np

from common import CACHE, HERE, SOCCER, guard, load, save
from proball import frame_files, inputs
from football.net import Vision

TAG = "specialist"


def main():
    start = time.monotonic()
    cv.setNumThreads(1)
    signature = guard(TAG, [Path(__file__), HERE/"proball.py",
                            *(SOCCER/"src/football").glob("*.py"), *(SOCCER/"models").glob("*.onnx")])
    net = None
    frames = frame_files()
    for key in sorted(frames, key=lambda k: len(frames[k])):
        dest = CACHE / TAG / (key+".json")
        job = frames[key]
        expected = [job[i][1] for i in range(len(job))]
        if dest.exists():
            known = load(dest)
            if known["signature"] != signature or known["hashes"] != expected:
                raise ValueError("stale diagnostic detections")
            continue
        if net is None:
            net = Vision("standard",cpu=True)
        if not net.specialist:
            raise ValueError("expected a dedicated ball model")
        images, (w, h), hashes = inputs(job)
        result = []
        for i, img in enumerate(images):
            width, height = img.shape[1], img.shape[0]
            raw = net.ball_candidates(img)
            ordered = sorted([[float(u)/width,float(v)/height,float(score),method] for u,v,score,method in raw],
                             key=lambda b:-b[2])
            if any(not (0<=x<=1 and 0<=y<=1 and 0<=c<=1) for x,y,c,_ in ordered):
                raise ValueError("invalid candidate")
            result.append(dict(i=i, candidates=ordered))
        save(dest,dict(signature=signature, hashes=hashes, width=w, height=h, key=key, rows=result))
        del images
        print(key,len(result),sum(bool(r["candidates"]) for r in result),round(time.monotonic()-start,1),flush=True)


if __name__ == "__main__":
    main()

