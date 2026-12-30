"""Replay the original TeamTrack official test partitions with unmodified file analyzers.

Both views may depict the same action. A sequence, not a match, is the unit of analysis.
The predictor never opens a label file. The separate scorer uses source frame indices.
"""
from __future__ import annotations
import argparse
import json
import time
from pathlib import Path

import cv2 as cv
import duckdb
from common import CACHE, RAW, SOCCER, STUDIO, file_hash, guard, load, save
from courts.geometry import Settings
from courts.session import Networks, analyse_clip
from football.analysis import run
from football.net import Vision

BASE = RAW / "teambench"
TAG = "video-test"


def clips(sport):
    db = duckdb.connect(config={"threads": 1})
    try:
        db.from_parquet(str(BASE / "splits.parquet")).create_view("partitions")
        db.from_parquet(str(BASE / "videos/index.parquet")).create_view("videos")
        rows = db.sql("""
            SELECT v.sequence, v.file, v.num_frames, v.fps, v.width, v.height, v.sha256
            FROM videos v JOIN partitions p USING (sequence)
            WHERE p.split='test' AND p.official AND p.start_frame=0 AND p.end_frame=v.num_frames
            ORDER BY sequence
        """).fetchall()
        chosen = [a for a in rows if a[0].startswith("Q4_" if sport == "basketball" else ("D_202", "F_202"))]
        if len(chosen) != (15 if sport == "basketball" else 19):
            raise ValueError("unexpected video list")
        return chosen
    finally:
        db.close()


# Court lines selected from first pictures only, in a 640 x 360 reference view.
# No player, ball or event annotation is used for camera placement.
def anchors(sequence):
    if sequence.startswith("Q4_top_"):
        points = ((93,41),(553,37),(558,286),(94,290))
    elif sequence.startswith("Q4_side_"):
        points = ((172,156),(477,156),(567,218),(79,217))
    else:
        raise ValueError("manual corner preset applies only to the two TeamTrack basketball views")
    return [[x/640,y/360] for x,y in points]


def main(sport, mode, only=None, calibrated=False):
    if mode is None:
        mode = "auto" if sport == "basketball" else "standard"
    tag = f"{TAG}-{sport}-{mode}"+("-anchors" if calibrated else "")
    court = sport == "basketball"
    if calibrated and not court:
        raise ValueError("preset is basketball-only")
    if court:
        files = [
            *(STUDIO/"courts").glob("*.py"), STUDIO/"courts/hoop-v1.onnx", STUDIO/"courts/overhead-v1.onnx",
            STUDIO/"courts/small-ball-v1.json", STUDIO/"models/basketball-yolox-m-640.onnx",
            SOCCER/"src/football/pose.py",
        ]
    else:
        files = [*(SOCCER/"src/football").glob("*.py"), *(SOCCER/"models").glob("*.onnx")]
    signature = guard(tag, files)
    cv.setNumThreads(1)
    config = {"sport": sport, "mode": mode, "ocr": False, "camera": "follow"}
    nets = None
    start = time.monotonic()
    for seq, rel, n, fps, width, height, digest in clips(sport):
        if only and seq not in only:
            continue
        path = BASE / rel
        target = CACHE/tag/(seq+".json")
        if file_hash(path) != digest:
            raise ValueError((seq,"mismatched video"))
        if target.exists():
            cached = load(target)
            if (cached["impl"], cached["digest"]) != (signature, digest):
                raise ValueError("stale video analysis")
            continue
        print("start",seq,round(time.monotonic()-start,1),flush=True)
        if nets is None:
            nets = Networks() if court else Vision(mode, cpu=True)
        if court:
            if calibrated:
                config.update(view="full",anchors=anchors(seq))
            result = analyse_clip(path,Settings.from_dict(config),nets=nets)
            if abs(result["fps"]-fps)>0.002:
                raise ValueError((seq,result["fps"],fps))
        else:
            result = run(path,config,vision=nets)
            if (width,height)!=(result["info"]["width"],result["info"]["height"]) or not result["complete"]:
                raise ValueError(seq)
        frames = result["frames"]
        metadata = dict(impl=signature, digest=digest, sport=sport, mode=mode, seq=seq, n=n, fps=fps, width=width, height=height)
        save(target,dict(**metadata,result=result))
        print("done",seq,len(frames),frames[-1]["t"],round(time.monotonic()-start,1),flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("sport",choices=("basketball","soccer"))
    p.add_argument("--mode")
    p.add_argument("--only",nargs="+")
    p.add_argument("--anchors",action="store_true")
    args=p.parse_args()
    main(args.sport,args.mode,args.only,args.anchors)

