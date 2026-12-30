"""Transfer first-view marks placed from just the photo via the existing app."""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
from zipfile import ZipFile

import cv2 as cv
import numpy as np

from common import CACHE, HERE, OUT, SOCCER, file_hash, guard, load, save
from field import SEED, TAG as PARENT, TS, MarkHistory, frame, picture, revision, ticks, test_sequences, ts_ref, verify_files
from football.analysis import Pipeline, settings
from football.net import Vision
from football.pitch import project
from mark_review import options

TAG = "marked-replay"
SEAL = "f2cf4dc34e977797d9e06acbebb1790cb3fb09662de30ba465e82e14fb06c984"
ARMS = ("placed", "ideal")
RATES = (25,30)


def review():
    path = HERE / "mark_seal.json"
    if file_hash(path) != SEAL:
        raise ValueError("pitch mark seal")
    stamp = load(path)
    for m, d in stamp["sha256"].items():
        if file_hash(HERE/m) != d:
            raise ValueError("pitch mark review changed")
    if file_hash(SOCCER / "web/landmarks.mjs") != stamp["menu"]:
        raise ValueError("changed operator controls")
    marks = load(HERE/"first_marks.json")
    if sorted(map(int, marks)) != list(range(10)) or sum(len(q["points"]) for q in marks.values()) != stamp["points"]:
        raise ValueError("first pictures")
    return stamp, marks


def marks_for(i, menu, rows, ref=None):
    marks = rows[str(i)]["points"]
    pixels = np.asarray([[x,y] for j,x,y in marks], dtype=float)
    ground = np.asarray([menu[j][:2] for j,x,y in marks], dtype=float)
    if ref is not None:
        pixels = project(np.linalg.inv(ref), ground)
    return np.column_stack((pixels/[1280,720],ground)).tolist()


def replay(z, paths, fps, points, model):
    cv.setRNGSeed(SEED)
    duration = len(paths)/fps
    cfg = settings(dict(mode="standard",ocr=False), duration)
    marks, failure = None, None
    first = picture(z.read(paths[0]),"ts")
    try:
        adjusted = settings(dict(mode="standard",ocr=False,views=[dict(t=0,points=points)]),duration)
        marks = MarkHistory((1280,720),[(cv.cvtColor(first,cv.COLOR_BGR2GRAY),points)])
        cfg = adjusted
    except ValueError as err:
        failure = str(err)
    app = Pipeline(cfg,model,marked=marks)
    predictions = []
    for index,t in ticks(len(paths),model.fps,fps):
        data = z.read(paths[index])
        predictions.append(dict(i=index, digest=hashlib.sha256(data).hexdigest(),
                                **frame(app,picture(data,"ts"),t)))
    return dict(predicted=predictions,unavailable=failure,rate=model.fps)


def implementation():
    return guard(TAG,[Path(__file__),HERE/"mark_review.py",SOCCER/"web/landmarks.mjs"])


def run(modes):
    stamp, rows = review()
    cv.setNumThreads(1)
    source_hash = verify_files()
    original, new = revision(), implementation()
    model, menu = None, options()
    with ZipFile(TS) as z:
        parts = test_sequences(z)
        if list(stamp["images"]) != list(parts):
            raise ValueError("different order of games")
        for mode in modes:
            for i,(key,paths) in enumerate(parts.items()):
                if hashlib.sha256(z.read(paths[0])).hexdigest() != stamp["images"][key]:
                    raise ValueError("reviewed a different image")
                ref = ts_ref(z,paths[0]) if mode=="ideal" else None
                points = marks_for(i,menu,rows,ref)
                for fps in RATES:
                    target = CACHE/TAG/f"{i:02}-{fps}-{mode}.json"
                    expected = dict(key=key,revision=original,adapter=new,seal=SEAL,inputs=source_hash,assumed=fps,
                                    arm=mode,marks=len(points),names=paths)
                    if target.exists():
                        record = load(target)
                        if any(record[k]!=v for k,v in expected.items()):
                            raise ValueError("stale pitch review")
                        continue
                    if model is None:
                        model = Vision("standard",cpu=True)
                        if model.fps!=6:
                            raise ValueError("model changed")
                    result = replay(z, paths, fps, points, model)
                    save(target,dict(**expected, **result))
                    print(mode,i,fps,len(points),sum(f["marked"] for f in result["predicted"]),
                          result["unavailable"] or "",flush=True)


if __name__=="__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--arms", choices=ARMS,nargs="+",default=ARMS)
    run(cli.parse_args().arms)
