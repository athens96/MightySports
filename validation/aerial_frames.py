"""Uniform source frames at the midpoint of each second. No player coordinates."""
from __future__ import annotations

import cv2 as cv
import numpy as np

import aerial_run as run
from score_video import pts

SECONDS=30
TICKS=np.arange(SECONDS)*1_000_000+500_000
PILOT=(0,30,60,90,120,150)
TUNE=(180,210,240)
SPLITS=("val","test")


def group(row):
    if row["split"] in SPLITS:
        return row["split"]
    start=int(row["seq"].split("_")[-2])
    if start in PILOT:
        return "learn"
    if start in TUNE:
        return "tune"
    return None


def source_list(keys=SPLITS):
    return [r for r in run.sources()if group(r)in keys]


def indices(meta):
    path=run.check_file(meta)
    ticks=pts(meta["seq"],meta["n"],path)
    ids=np.searchsorted(ticks,TICKS,side="right")-1
    assert np.all(ticks[ids]<=TICKS)and np.all(ticks[ids+1]>TICKS)
    return ticks,ids


def pairs(meta):
    """Decode in order, including the earlier 6 Hz sample for motion features."""
    path=run.filename(meta)
    ticks,ids=indices(meta)
    earlier=np.searchsorted(ticks*6,TICKS*6-1_000_000,side="right")-1
    cap=cv.VideoCapture(str(path),cv.CAP_FFMPEG,[cv.CAP_PROP_N_THREADS,2])
    if not cap.isOpened() or cap.get(cv.CAP_PROP_FRAME_COUNT)!=meta["n"]:
        raise ValueError("failed to open "+meta["seq"])
    i=-1
    try:
        for k,(start,end)in enumerate(zip(earlier,ids,strict=True)):
            images=[]
            for target in (start,end):
                while i<target:
                    if not cap.grab():
                        raise ValueError("truncated clip")
                    i+=1
                ok,img=cap.retrieve()
                if not ok or img.shape!=(meta["height"],meta["width"],3):
                    raise ValueError("resolution mismatch")
                if abs(1000*cap.get(cv.CAP_PROP_POS_MSEC)-ticks[i])>2 or abs(cap.get(cv.CAP_PROP_POS_FRAMES)-i-1)>.001:
                    raise ValueError("unexpected sample time")
                images.append(img)
            yield k,int(end),images[0],images[1]
    finally:
        cap.release()


def check():
    for v in source_list(["learn"])[:2]:
        few=pairs(v)
        k,i,prev,img=next(few)
        print(v["seq"],i,prev.shape,img.shape)
        few.close()


if __name__=="__main__":
    check()

