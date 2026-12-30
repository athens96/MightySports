"""Local-only full-stream Replay of the public MLB-YouTube animated examples."""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import subprocess
import time

from PIL import Image, ImageSequence
import cv2 as cv
import numpy as np

from common import BASEBALL, HERE, OUT, RAW, file_hash, guard, load, save

TAG="league-film"
ENGINE=BASEBALL/"engine"
MODELS=BASEBALL.parent/"out/broadcast/models"
NAMES=("ball","bunt","foul","hbp","hit","neg","strike","swing")
CLIPS=tuple(k+str(i) for k in NAMES for i in (1,2))
ARMS=(("full",1,1),("pixel",0,1),("half",1,2),("sparse",1,5))
CONFIG=[(mode,net,step,phase) for mode,net,step in ARMS for phase in range(step)]


def source_version():
    private=[HERE/n for n in ("BIG_LEAGUE_FILM.md","league_film.mjs","league_film.py")]
    assets=[ENGINE/k for k in ("roles.bin","ball.onnx","jersey.onnx")]
    assets+=[MODELS/k for k in ("rtmo-s.onnx","movenet-multipose.onnx")]
    assets+=[BASEBALL/n for n in ("prepare-vision.mjs",
              "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm")]
    # Engine and public have a few identical basenames. Record them in separate stages.
    return dict(engine=guard(TAG, private+assets+list(ENGINE.glob("*.mjs"))),
                public=guard(TAG+"-views",list((BASEBALL/"public").glob("*.mjs"))))


def paths():
    by=load(OUT/"mlbyt-inputs.json")
    files={}
    for name in CLIPS:
        key=f"mlbyt/examples/{name}.gif"
        f=RAW/key
        size=f.stat().st_size
        if (size!=by[key]["size"] or hashlib.sha1(f"blob {size}\0".encode()+f.read_bytes()).hexdigest()
                !=by[key]["digest"]):
            raise ValueError("GIF changed")
        files[name]=f
    if len({file_hash(p) for p in files.values()}) != 16:
        raise ValueError("duplicate examples")
    return files


def pixels(path):
    with Image.open(path) as image:
        if image.format!="GIF" or image.size!=(454,256):
            raise ValueError("published GIF dimensions")
        frames=[]
        for pic in ImageSequence.Iterator(image):
            if pic.info.get("duration")!=40 or pic.size!=image.size:
                raise ValueError("source PTS")
            rgba=np.asarray(pic.convert("RGBA"))
            if rgba[:,:,3].min()!=255:
                raise ValueError("unresolved transparency")
            frames.append(cv.resize(rgba,(960,540),interpolation=cv.INTER_LINEAR))
        if not 30<len(frames)<180 or len(frames)!=image.n_frames:
            raise ValueError("GIF coverage")
    return frames


def valid(trial, config, n):
    mode, use, step, phase=config
    times=list(range(40*phase, n*40, step*40))
    if ((trial["mode"],trial["code"],trial["step"],trial["start"])!=config or
        trial["n"]!=len(times) or trial["stats"]["frames"]!=len(times) or
        [r[0] for r in trial["records"]]!=times):
        raise ValueError("observation count")
    final={r["id"] for r in trial["events"]}
    seen={k["id"] for row in trial["records"] for k in row[-1]}
    if (final!=seen or len(final)!=len(trial["events"]) or
        any(q["ms"]>times[-1] or q["confirmed"]>times[-1] for q in trial["events"])):
        raise ValueError("lost or impossible event")
    if (not use or step==5) and any("learnedBall" in e["signals"] for e in trial["events"]):
        raise ValueError("unexpected network event")


def replay(process, frames, config):
    mode,use,step,phase=config
    subset=frames[phase::step]
    process.stdin.write(struct.pack(">4I",len(subset),use,phase,step))
    for pic in subset:
        process.stdin.write(memoryview(pic).cast("B"))
    process.stdin.flush()
    while line:=process.stdout.readline():
        if line.startswith(b"CLIP "):
            trial=dict(mode=mode,**json.loads(line[5:]))
            valid(trial,config,len(frames))
            return trial
        print(line[:120])
    raise ValueError("worker ended early")


def read(name,stamp,path):
    data=load(OUT/TAG/(name+".json"))
    if (data["name"]!=name or data["version"]!=stamp or file_hash(path)!=data["image"] or
            len(data["trials"])!=len(CONFIG)):
        raise ValueError("video source changed")
    for trial,config in zip(data["trials"],CONFIG,strict=True):
        valid(trial,config,data["frames"])
    return data


def run(samples):
    stamp=source_version()
    files=paths()
    start=time.monotonic()
    with subprocess.Popen(["node",HERE/"league_film.mjs",BASEBALL],
                          stdout=subprocess.PIPE,stdin=subprocess.PIPE) as process:
        try:
            for name in samples:
                dst=OUT/TAG/(name+".json")
                path=files[name]
                if not dst.exists():
                    frames=pixels(path)
                    trials=[]
                    for cfg in CONFIG:
                        trial=replay(process,frames,cfg)
                        trials.append(trial)
                        print(name,cfg[0],cfg[3],trial["n"],len(trial["events"]),
                              round(time.monotonic()-start,1),flush=True)
                    save(dst,dict(name=name,frames=len(frames),image=file_hash(path),
                                  trials=trials,version=stamp))
                    del frames
                read(name,stamp,path)
            process.stdin.write(bytes(16))
        finally:
            process.stdin.close()
        if process.wait()!=0 or process.stdout.read().strip():
            raise ValueError("model did not stop cleanly")


if __name__=="__main__":
    opts=argparse.ArgumentParser()
    opts.add_argument("--single",choices=CLIPS)
    arg=opts.parse_args()
    run((arg.single,) if arg.single else CLIPS)
