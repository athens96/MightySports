"""Compare file frames and two in-memory JPEG settings. No labels in this step."""
from __future__ import annotations

import argparse
from collections import Counter
from pathlib import Path
import time

import cv2 as cv

from common import OUT, HERE, CACHE, RAW, SOCCER, STUDIO, guard, file_hash, load, save
from courts import session
from courts.detector import Networks
from courts.geometry import Settings
from courts.tracking import BallTracker
from football.pose import available
from racket_info import TEST, metadata
from racket_pack import require

TAG = "racket-codec"
SAMPLE = (241,378,*TEST)
QUALITIES = (0,91,95)


def locked():
    web = STUDIO/"web/court-capture.mjs"
    require("mode === 'detail' ? 0.95 : 0.91" in web.read_text(), "web quality levels changed")
    return guard(TAG,[Path(__file__),HERE/"tennis.py",HERE/"RACKET_CODEC.md",HERE/"racket_info.py",
        HERE/"racket_pack.py",HERE/"fetch.py",web,*(STUDIO/"courts").glob("*.py"),
        STUDIO/"models/tennis-ball.onnx",SOCCER/"src/football/pose.py",*available().values(),
        OUT/"rv-auto-implementation.json"])


def cache(key,q):
    return CACHE/TAG/f"{key}-{q}.json"


def signature(key,q,token,m):
    require(key in SAMPLE and q in QUALITIES and m[key]["split"]==("test"if key in TEST else "train"),
            "unexpected footage")
    file = RAW/"rack"/f"{key:04}.mp4"
    return dict(key=key,q=q,locked=token,n=m[key]["n"],fps=m[key]["fps"],sha256=file_hash(file))


class Proposals(BallTracker):
    """Snapshot the exact proposals and then return the unchanged original selection."""
    def update(self,image,t,shot,boxes,people):
        h,w = image.shape[:2]
        self.values = [[v["u"],v["v"],v["source"]] for b in boxes if b.kind=="ball"
                       for v in [session._ball(b,None,w,h)]]
        return super().update(image,t,shot,boxes,people)


def input_frame(image,quality):
    require(image is not None and image.shape==(1080,1920,3),"same input dimensions")
    if quality==0:
        return image,0
    ok,b = cv.imencode(".jpg",image,[cv.IMWRITE_JPEG_QUALITY,quality])
    require(ok,"JPEG encode")
    return session.decode_frame(b.tobytes()),b.size


def frames(meta,nets):
    cfg = Settings.from_dict(dict(sport="tennis",mode="auto",fps=60,camera="follow"))
    app = session.Session(cfg,nets)
    app.balls = Proposals(cfg)
    key = meta["key"]
    data = cv.VideoCapture(str(RAW/"rack"/f"{key:04}.mp4"))
    try:
        fps = data.get(cv.CAP_PROP_FPS)
        require(data.isOpened() and abs(fps-meta["fps"])<1e-4 and fps<=60,"real frame rate")
        result = []
        for j,t in enumerate(session._timed_frames(data,0,fps)):
            ok,image = data.retrieve()
            require(ok and abs(t*fps-j)<.15,"frame timestamps")
            obs,n = input_frame(image,meta["q"])
            step = app.step(obs,t)
            touch = step["ball"]
            proposed = app.balls.values
            result.append(dict(t=step["t"],ball=touch,status=step["status"],candidates=proposed,payload=n))
    finally:
        data.release()
    return result


def validate(rows,meta):
    require(len(rows)==meta["n"],"complete replay")
    for i,row in enumerate(rows):
        require(abs(row["t"]*meta["fps"]-i)<.15 and bool(row["payload"])==bool(meta["q"]),"time and codec")
        for x,y,source in row["candidates"]:
            require(0<=x<=1 and 0<=y<=1 and source,"candidate geometry")
    if meta["q"]:
        return {}
    earlier = load(CACHE/"rv-auto"/(str(meta["key"])+".json"))
    require(earlier["digest"]==meta["sha256"] and earlier["frames"]==meta["n"],"earlier run population")
    paired = list(zip(rows,earlier["stream"],strict=True))
    require(all(a["t"]==b["t"] for a,b in paired),"time parity")
    return dict(frames=len(rows),different=sum(r["ball"]!=v["ball"]for r,v in paired),
                status=Counter(q["status"] for q in rows)==earlier["state"])


def read(meta):
    result = load(cache(meta["key"],meta["q"]))
    require(result["meta"]==meta,"changed model, implementation, or data")
    return result["data"],validate(result["data"],meta)



def run(keys):
    cv.setNumThreads(1)
    cfg = metadata()
    token = locked()
    nets = Networks()
    require(len(SAMPLE)==len(set(SAMPLE))==24 and sum(cfg[k]["n"]for k in SAMPLE)==7905,"sample")
    started = time.monotonic()
    history = {}
    for key in keys:
        for q in QUALITIES:
            src = signature(key,q,token,cfg)
            name = cache(key,q)
            if not name.exists():
                data = frames(src,nets)
                validate(data,src)
                save(name,dict(meta=src,data=data))
            data,summary = read(src)
            if not q:
                history[str(key)]=summary
            print(key,q,len(data),summary,round(time.monotonic()-started,2),flush=True)
    require(locked()==token,"same model")
    if set(keys)==set(SAMPLE):
        save(OUT/TAG/"done.json",dict(locked=token,history=history))


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--only",nargs="+",choices=SAMPLE,type=int)
    args = parser.parse_args()
    run(args.only or SAMPLE)

