"""Cross-check the graphic detector on other local feeds without replay labels."""
import argparse
from pathlib import Path
from time import perf_counter

import cv2 as cv

import gs_source
from common import file_hash, save
from football import broadcast_wipe as graphic
from football.media import decode, probe


def broadcast(path, hz):
    info = probe(path)
    detector = graphic.DiagonalWipe()
    markers, count = [], 0
    for t, frame in decode(path, info, hz, 0., info["duration"]):
        if hz==6:
            ok, encoded = cv.imencode(".jpg",frame,[cv.IMWRITE_JPEG_QUALITY,96])
            if not ok:
                raise ValueError("JPEG input failed")
            frame = cv.imdecode(encoded,cv.IMREAD_COLOR)
        if detector.observe(frame,t):
            markers.append(t)
        count+=1
    return dict(frames=count,signals=markers)


def sequence(source,key):
    observers = {r:graphic.DiagonalWipe() for r in (6,10)}
    times = {r:dict(gs_source.ticks(r)) for r in observers}
    counts = {r:dict(frames=0, signals=[]) for r in observers}
    for i in sorted(set(times[6])|set(times[10])):
        frame,_ = gs_source.read_inputs(source,key,i)
        for rate, detector in observers.items():
            if i in times[rate]:
                t=times[rate][i]
                if detector.observe(frame,t):
                    counts[rate]["signals"].append(t)
                counts[rate]["frames"]+=1
    return counts


def run(destination, film):
    cv.setNumThreads(1)
    start = perf_counter()
    engine = Path(graphic.__file__)
    digest = file_hash(engine)
    def status(name,n):
        print(name,n,round(perf_counter()-start,1),flush=True)
    if film:
        feeds={}
        for rate in (6,10):
            feeds[rate]=broadcast(film,rate)
            status(rate,feeds[rate]["frames"])
        data=dict(source=file_hash(film),film=feeds)
    else:
        games={}
        releases={}
        for split in gs_source.SPLITS:
            with gs_source.open_split(split) as (source,keys,checksum):
                releases[split]=checksum
                for k in keys:
                    if k in games:
                        raise ValueError("repeated clip")
                    games[k]=sequence(source,k)
                    if len(games)%5==0:
                        status(split,len(games))
        data=dict(source=releases,clips=games)
    if digest!=file_hash(engine):
        raise ValueError("changed detector")
    save(destination,dict(detector=digest,**data))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination",type=Path)
    parser.add_argument("--film",type=Path)
    args=parser.parse_args()
    run(args.destination,args.film)
