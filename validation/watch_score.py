"""Isolate when the score graphic confirmed a goal in the Belmont recording.

Use the saved share's field/close decisions, without reading its events. This
tests score OCR, not the shot detector, video transport, or UI delivery. The
same two graphics recur across all sampling phases and encodings.
"""
import argparse
from collections import Counter
import json
from pathlib import Path

import cv2 as cv

from common import SOCCER, file_hash, load
from football import captions, media

DIGEST = "9eb697b94413cefc4624bf82c1ce7f93b192729a8432aa2f1f4e8850e5064dbe"
# First visible number change sampled at 30 Hz, NOT time of ball crossing.
WINDOWS = ((970, 1001, (0, 0), 987.60), (4904, 4951, (0, 1), 4921.2333))


def classify(events, score, change):
    expected = (0,1) if score == (0,0) else (1,1)
    side = "A" if expected == (0,1) else "H"
    actual = [e for e in events if e["type"] != "check"]
    if not actual or (len(actual) == 1 and actual[0]["t"] >= change and actual[0]["type"] == "score"):
        return dict(uninitialised=1)
    base, *later = actual
    if tuple(base["score"]) != score or base["type"] != "score" or base["known"] > change:
        return dict(unexpected=1)
    if not later:
        return dict(missing=1)
    e = later[0]
    if (len(later) != 1 or e["type"] != "goal" or e["side"] != side or tuple(e["score"]) != expected
            or e["t"] < change - 1/30 or e["known"] < e["t"]):
        return dict(unexpected=1)
    return dict(delay=round(e["known"] - change, 4))


def samples(rows, states):
    i = -1
    for t, img in rows:
        while i+1 < len(states) and states[i+1]["t"] <= t:
            i += 1
        yield t, img, states[i]["state"] if i >= 0 else "gap"


def run(output, path, source):
    from rapidocr_onnxruntime import RapidOCR

    if file_hash(path) != DIGEST:
        raise ValueError("wrong match or version")
    cv.setNumThreads(1)
    code = [Path(__file__), Path(captions.__file__), Path(media.__file__)]
    versions = {p.name:file_hash(p) for p in code}
    engine = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1, det_limit_type="max")
    frames = load(source)["frames"]
    if not frames or frames[0]["t"] != 0 or frames[-1]["t"] < WINDOWS[-1][1]:
        raise ValueError("need source timing across both goals")
    info = media.probe(path)
    results = []
    for start, end, score, change in WINDOWS:
        for fps in (4, 6, 10):
            for quality in (96, 88, 0):
                # Vary the time of the first regular board scan independently
                # from the frames. No signal from goal or shot labels is used.
                readers = [captions.ScoreReader(engine=engine) for _ in range(4)]
                for i, reader in enumerate(readers):
                    reader.next["board"] = start + i * .8
                for t, img, state in samples(media.decode(path, info, fps, start, end), frames):
                    if state != "play":
                        for reader in readers:
                            reader.gap(t, hard=state in ("gap", "skip", "repeat"))
                        continue
                    if quality:
                        ok, jpg = cv.imencode(".jpg", img, [cv.IMWRITE_JPEG_QUALITY, quality])
                        if not ok:
                            raise RuntimeError("encoding error")
                        img = cv.imdecode(jpg, 1)
                    for reader in readers:
                        reader.step(img, t, None)
                batch = []
                for i, reader in enumerate(readers):
                    result = classify(reader.events, score, change)
                    batch.append(result.get("delay", next(iter(result))))
                    results.append(dict(change=change, fps=fps, quality=quality, offset=.8*i, result=result,
                                        events=reader.events))
                print(change, fps, quality, batch, flush=True)
    if versions != {p.name:file_hash(p) for p in code}:
        raise ValueError("source changed")
    counts = Counter(next(iter(r["result"])) for r in results)
    with output.open("x") as out:
        json.dump(dict(video=DIGEST, record=file_hash(source), code=versions, results=results, counts=counts),
                  out, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("record", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--video", type=Path, default=SOCCER/"data/belmont.mp4")
    args = parser.parse_args()
    run(args.output, args.video, args.record)
