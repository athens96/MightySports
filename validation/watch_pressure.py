"""Validate queue behaviour on real images using a virtual capture clock.

The input to the production ScreenFeed is a sequence of 854×480 JPEGs. Only
time spent decoding or analysing those samples advances the clock under load.
An idle worker jumps to the next capture instant. Playback speed can exceed
one to stress the bounded queue. These are replay results, not browser latency.
"""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import time

import cv2 as cv

from common import file_hash
from football import analysis
from football.live import ScreenFeed
from football.net import Vision
import gs_match
import gs_reference
import gs_source

WIDTH, HEIGHT = 854, 480
RATE = 6


class ClockFeed(ScreenFeed):
    """Push arrivals before a pull. Never inspect future pixels to schedule work."""

    def __init__(self, frames, fps, speed):
        self.now = 0
        self.speed = speed
        self.images = frames
        super().__init__(WIDTH, HEIGHT, fps, clock=lambda: self.now)

    def _pop(self):
        if not self.queue and self.sent < len(self.images):
            self.now = max(self.now, self.sent/self.fps)
        while self.sent < len(self.images) and self.sent/self.fps <= self.now+1e-9:
            if not self.push(self.sent, self.images[self.sent]):
                raise RuntimeError("frame rejected")
        if not self.queue:
            self.signal("stop")
        return super()._pop()

    def finish(self, seconds):
        if not (math.isfinite(seconds) and seconds >= 0):
            raise ValueError("clock reset")
        self.now += self.speed * seconds


def trial(images, app, adaptive, speed, clock=time.monotonic):
    feed = ClockFeed(images, RATE, speed)
    times, delays, frames, costs = [], [], [], []
    levels = Counter()
    reduced = 0
    with feed:
        source = iter(feed)
        while True:
            before = clock()
            item = next(source, None)
            if item is None:
                break
            at, img = item
            if img is None:
                frame = app.gap(at)
            else:
                level = feed.pressure() if adaptive else 0
                frame = app.observe(at, img, pressure=level)
                levels[level] += 1
                if frame.get("limited"):
                    reduced += 1
            duration = clock() - before
            feed.finish(duration)
            if img is not None:
                delays.append(feed.now-at)
                times.append(duration)
            frames.append(frame)
            costs.append(round(duration*1000, 4))
    if not delays or len(frames) != len(images) or feed.sent != len(images) or feed.lost+len(times) != feed.sent:
        raise ValueError("incomplete experiment")
    return dict(stream=feed.stats(), reduced=reduced, levels=levels, seconds=sum(times),
                lag95=sorted(delays)[math.ceil(.95*len(delays))-1], costs=costs, frames=frames,
                events=app.game.events)


def scaled(f):
    """Return to gs_match's 1280 × 720 image convention. Keep pitch metres."""
    def xy(x,y):
        return [x*gs_source.W/WIDTH, y*gs_source.H/HEIGHT]
    people = [p[:3]+xy(*p[3:5])+xy(*p[5:7])+p[7:] for p in f["p"]]
    b = f["b"]
    return {**f, "b": xy(*b[:2])+b[2:] if b else [], "p":people}


def score(images, result, truth):
    counts = Counter(ticks=len(images), gaps=result["stream"]["gaps"], limited=result["reduced"])
    for (i,t),(_,checksum),f in zip(gs_source.ticks(RATE), images, result["frames"], strict=True):
        if f["t"] != t or checksum != truth["frames"][i]:
            raise ValueError("wrong frame identity")
        pair = gs_match.pair(i, truth["rows"][i], scaled(f))
        counts.update(gs_match.ball(pair))
        counts.update(athletes=len(pair.athletes), boxes=len(pair.candidates), matched=len(pair.pairs),
                      mapped=int(f["map"]), play=int(f["state"]=="play"), pose=int("pose" in f))
    return counts


def read_frames(archive, key):
    frames = []
    for i,_ in gs_source.ticks(RATE):
        img, checksum = gs_source.read_inputs(archive,key,i)
        small = cv.resize(img,(WIDTH,HEIGHT),interpolation=cv.INTER_AREA)
        ok, data = cv.imencode(".jpg",small,[cv.IMWRITE_JPEG_QUALITY, 96])
        if not ok:
            raise ValueError("failed to encode screen")
        frames.append((data.tobytes(), checksum))
    return frames


def run(path, split, limit, speed, cpu=False, offset=0):
    if not math.isfinite(speed) or speed<=0 or limit<1 or offset<0:
        raise ValueError("check range or speed")
    path.mkdir(exist_ok=False)
    code = [Path(__file__),Path(gs_match.__file__),Path(gs_source.__file__),
            *sorted(Path(analysis.__file__).parent.glob("*.py"))]
    engine = {p.name:file_hash(p) for p in code}
    cv.setNumThreads(2)
    net = Vision("standard",cpu=cpu)
    if not net.specialist or net.fps!=RATE:
        raise ValueError("expected standard detectors")
    games, totals = [],defaultdict(Counter)
    tags = gs_reference.version()
    with gs_source.open_split(split) as (archive,names,digest):
        keys = sorted(names)[offset:offset+limit]
        if len(keys)!=limit:
            raise ValueError("insufficient clips")
        for n,key in enumerate(keys):
            inputs = read_frames(archive,key)
            pictures = [q[0] for q in inputs]
            # Same clip, same images, no dropped ticks in the unqueued arm.
            # Alternate whether the loaded standard or adaptive pass goes first.
            order = ["standard","adaptive"]
            if n%2:
                order.reverse()
            trials = {}
            for mode in ["unqueued", *order]:
                app = analysis.Pipeline(
                    analysis.settings(dict(mode="standard",ocr=False,pose="auto",shirts=False),30), net)
                if not app.pose.paths:
                    raise ValueError("missing pose weights")
                trials[mode] = trial(pictures, app, mode=="adaptive", 0 if mode=="unqueued" else speed)
            truth = gs_reference.read(key,split,tags)
            runs = {}
            for mode,data in trials.items():
                counts = score(inputs,data,truth)
                totals[mode].update(counts)
                runs[mode] = dict(counts=counts, seconds=data["seconds"], lag95=data["lag95"],
                                  levels=data["levels"])
            filename = path/(key+".json")
            with filename.open("x") as out:
                json.dump(trials,out,allow_nan=False)
            games.append(dict(clip=key, order=order, jpeg=hashlib.sha256(b"".join(pictures)).hexdigest(),
                              replay=file_hash(filename), runs=runs))
            print(key,[(k,round(q["seconds"],2),q["counts"]["gaps"],q["counts"]["ballHit"])
                       for k,q in runs.items()],flush=True)
    if engine != {p.name:file_hash(p) for p in code}:
        raise ValueError("source changed during run")
    with (path/"summary.json").open("x") as out:
        json.dump(dict(engine=engine,source=digest,split=split,fps=RATE,speed=speed,cpu=cpu,
                       games=games,totals=totals),out,indent=2,allow_nan=False)


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output",type=Path)
    parser.add_argument("--split",choices=gs_source.SPLITS,default="valid")
    parser.add_argument("--limit",type=int,default=6)
    parser.add_argument("--offset",type=int,default=0)
    parser.add_argument("--speed",type=float,required=True,help="media seconds elapsed per compute second")
    parser.add_argument("--cpu",action="store_true")
    args = parser.parse_args()
    run(args.output,args.split,args.limit,args.speed,args.cpu,args.offset)
