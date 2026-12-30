"""Run the installed soccer-specific ball detector as a cross-sport diagnostic only."""
from __future__ import annotations
import time

import cv2 as cv
from common import CACHE,HERE,SOCCER,save,load,guard
from football.net import Vision
import diamond_features as samples

TAG="diamond-transfer"


def revision():
    return guard(TAG,[HERE/k for k in ("diamond_transfer.py","diamond_data.py","diamond_features.py","DIAMOND.md")]+[
        SOCCER/"src/football/net.py", SOCCER/"models/ball11.onnx"])


def dest(row):
    return CACHE/TAG/(row["sha"]+".json")


def read(row,sig):
    doc=load(dest(row))
    if doc["version"]!=sig or doc["sha"]!=row["sha"]:
        raise ValueError("detector changed")
    return doc["items"]


def main():
    cv.setNumThreads(1)
    revision_id=revision()
    m=Vision("standard",cpu=True)
    assert m.specialist
    start=time.monotonic()
    with samples.reader()as decode:
        rows=[r for r in samples.images()if r["split"]!="train"]
        for i,r in enumerate(rows,1):
            dst=dest(r)
            if dst.exists():
                read(r,revision_id)
                continue
            img=decode(r)
            h,w=img.shape[:2]
            detections=sorted(m.ball_candidates(img),key=lambda b:-float(b[2]))
            if not all(k=="expert"for x,y,s,k in detections):
                raise ValueError("other detector")
            result=[[float(x/w),float(y/h),float(s)]for x,y,s,_ in detections]
            save(dst,dict(sha=r["sha"],version=revision_id,items=result))
            if i==1 or not i%100 or i==len(rows):
                print(i,len(rows),round(time.monotonic()-start,2),flush=True)
    assert revision_id==revision()


if __name__=="__main__":
    main()

