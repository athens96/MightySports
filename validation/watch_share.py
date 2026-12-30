"""Send a local match to the real screen input and poll it at playback speed.

No browser, login, audio, HTTP server or desktop capture. The local file
replaces the browser's media source. Input JPEGs exist in memory only.
"""
from __future__ import annotations

import argparse
import math
import time
from collections import Counter
from pathlib import Path

import cv2 as cv

from common import SOCCER, file_hash, load
from football.jobs import Store
from football.media import decode, probe
from football.net import MODES
from watch_broadcast import Delivery, encode


def distribution(values):
    vals = sorted(values)
    if not vals:
        return dict(n=0)

    def pct(p):
        return round(vals[math.ceil(len(vals) * p) - 1], 4)

    return dict(n=len(vals), p50=pct(.5), p95=pct(.95), p99=pct(.99), maximum=pct(1))


class Receiver:
    def __init__(self, publish):
        self.publish = publish
        self.doc = {"frames": []}
        self.first = None
        self.latest = []
        self.usable = []
        self.gaps = 0
        self.last_image = None
        self.last_wall = 0
        self.final = False

    def read(self, packet, elapsed):
        if packet["phase"] in ("failed", "stopped"):
            raise RuntimeError(packet["error"] or packet["phase"])
        if self.final or elapsed < self.last_wall:
            raise ValueError("poll after completion or wall time reversal")
        self.last_wall = elapsed
        live = packet["record"]
        frames = self.doc["frames"]
        if packet["after"] != len(frames) or packet["total"] != len(frames) + len(live["frames"]):
            raise ValueError("non-contiguous delivery")
        for frame in live["frames"]:
            t = frame["t"]
            if t > elapsed + .0001 or abs(t - len(frames)/live["fps"]) > .0001:
                raise ValueError("future or out-of-order frame")
            if frame["state"] == "gap":
                self.gaps += 1
            else:
                self.last_image = t
                if self.first is None:
                    self.first = round(elapsed, 4)
            frames.append(frame)
        self.final = packet["phase"] == "done"
        if self.final or live["frames"]:
            self.doc.update(live, frames=frames)
            self.publish(self.doc)
        if frames and not self.final:
            self.latest.append(round(elapsed - frames[-1]["t"], 4))
            if self.last_image is not None:
                self.usable.append(round(elapsed - self.last_image, 4))

    def complete(self, saved):
        return self.final and bool(self.doc["frames"]) and saved.get("complete") and saved == self.doc

def run_movie(path, dest, options, start, end, cpu=False):
    info = probe(path)
    end = end or info["duration"]
    if not (0 <= start < end - 1 <= info["duration"] - 1):
        raise ValueError("Choose an interval in the recording lasting over a second")
    fps = MODES[options["mode"]][0]
    dest.mkdir(parents=True, exist_ok=False)
    store = Store(dest, cpu=cpu)
    sample_rate = .32  # The share UI polls every 320 ms.
    manifest = dict(
        video=file_hash(path), source=info, start=start, end=end, config=options, cpu=cpu,
        fps=fps, quality=96, poll=sample_rate,
        files={p.name:file_hash(p) for p in sorted((SOCCER/"src/football").glob("*.py"))},
        runner=file_hash(Path(__file__)),
    )
    (dest/"inputs.json").write_text(encode(manifest)+"\n")
    samples = decode(path, info, fps, start, end)
    from itertools import chain
    first = next(samples)
    encoded = []
    total = 0
    with (dest/"ledger.ndjson").open("x") as ledger, (dest/"delivery.ndjson").open("x") as raw:
        journal = Delivery(raw, ledger)
        receiver = Receiver(journal)
        key, actual = store.screen(info["sampleWidth"], info["sampleHeight"], options)
        job = store.job
        started = journal.start = time.monotonic()
        poll_at = sample_rate

        def now():
            return time.monotonic() - started

        def poll():
            packet = job.state(len(receiver.doc["frames"]))
            receiver.read(packet, now())

        def advance(target):
            nonlocal poll_at
            while True:
                elapsed = now()
                if elapsed >= poll_at:
                    poll()
                    poll_at = now() + sample_rate
                elif elapsed < target:
                    # Pace each frame against its media timestamp. Never queue
                    # pre-decoded future content into the analyser.
                    time.sleep(min(target, poll_at)-elapsed)
                else:
                    return

        try:
            if fps != actual:
                raise ValueError("unexpected sample rate")
            for tick, (at, image) in enumerate(chain([first], samples)):
                if abs(at-start-tick/fps) > .0001:
                    raise ValueError("unexpected source time")
                total = tick+1
                advance(tick/fps)
                if now() >= (tick+1)/fps:
                    continue
                ok, jpg = cv.imencode(".jpg", image, [cv.IMWRITE_JPEG_QUALITY, 96])
                if not ok or not job.live.push(tick, jpg.tobytes()):
                    raise RuntimeError("share frame rejected")
                encoded.append(now()-tick/fps)
            advance(min(end-start,total/fps))
            job.signal("stop", total-1)
            while not receiver.final:
                if now() > end-start+90:
                    raise TimeoutError("share did not drain")
                advance(poll_at)
        finally:
            samples.close()
            if job.phase in ("running", "paused"):
                job.signal("stop")
            job.thread.join(30)
    source = store.reports/(key+".json")
    saved = load(source)
    stable = receiver.complete(saved) and journal.verify(saved)
    doc = dest/"output.json"
    doc.write_text(encode(saved)+"\n")
    frames = saved["frames"]
    states = Counter(f["state"] for f in frames)
    stats = dict(
        complete=saved["complete"], sha256=file_hash(doc), stableFrames=stable,
        elapsed=round(now(),4), ticks=total, frames=len(frames), stream=saved["stream"],
        firstImage=receiver.first, delivery=distribution(receiver.latest),
        imageAge=distribution(receiver.usable), inputDelay=distribution(encoded),
        deliveries=journal.steps, states=states, events=len(saved["events"]),
        mapped=sum(bool(f.get("map")) for f in frames),
        ball=sum(bool(f.get("b")) for f in frames), summary=saved.get("summary"),
    )
    (dest/"run.json").write_text(encode(stats)+"\n")
    print(encode(stats),flush=True)
    if not stable or len(frames)!=total or states.get("gap",0)!=receiver.gaps:
        raise ValueError("partial share or altered frames")
    return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video",type=Path)
    parser.add_argument("dest",type=Path)
    parser.add_argument("--start",type=float,default=0)
    parser.add_argument("--end",type=float)
    parser.add_argument("--mode",choices=MODES,default="standard")
    parser.add_argument("--cpu",action="store_true")
    parser.add_argument("--no-pose",action="store_true")
    parser.add_argument("--no-ocr",action="store_true")
    args=parser.parse_args()
    config=dict(home="",away="",mode=args.mode,pose="off" if args.no_pose else "auto",
                ocr=not args.no_ocr,shirts=False)
    run_movie(args.video,args.dest,config,args.start,args.end,args.cpu)
