"""Compare action models with the ball rule on the same match videos.

`replay` sends every picture of a labelled clip through the app once. The ball
rule alone and with each candidate network then share the same players, ball and
court. `score` turns the records into events with the shipped history and
matches them one to one with the labels. Run with PYTHONPATH at the MightySports
directory. Labels are read only by `score`.

tennis  TrackNet broadcasts, strokes marked by people
basket  TeamTrack side view, passes derived from boxes drawn by people
"""

from __future__ import annotations

import argparse
import csv
import json
import subprocess
from dataclasses import asdict
from pathlib import Path

import cv2 as cv
import numpy as np

from courts import action
from courts.detector import Networks
from courts.geometry import Settings
from courts.session import Session, decode_frame

HERE = Path(__file__).resolve().parents[2]
TOLERANCE = {"tennis": 0.2, "basketball": 0.5}
KINDS = {"tennis": ["stroke", "serve"], "basketball": ["pass", "change", "shot", "gap"]}
EVENTS = """
import { createInterface } from 'node:readline'
const [web, levels, list] = process.argv.slice(1)
const kinds = JSON.parse(list)
const { CourtHistory } = await import(web + '/court-analysis.mjs')
const { swingLevels } = await import(web + '/court-tennis.mjs')
const { releaseLevels } = await import(web + '/court-hoops.mjs')
Object.assign(swingLevels, JSON.parse(levels))
Object.assign(releaseLevels, JSON.parse(levels))
for await (const line of createInterface({ input: process.stdin }))
  console.log(JSON.stringify(new CourtHistory(JSON.parse(line)).events
    .filter(e => kinds.includes(e.kind)).map(e => e.t)))
"""


def rallies(source):
    found = sorted(source.glob("game*/Clip*/Label.csv"))
    if not found:
        raise SystemExit("game번호/Clip번호/Label.csv 구조의 자료가 필요합니다.")
    for path in found:
        game = int(path.parent.parent.name[4:])
        yield f"{game:02}-{int(path.parent.name[4:]):02}", path.parent


def hits(folder):
    """Middle of every consecutive run of status 1, in stills."""
    with (folder / "Label.csv").open(encoding="utf-8-sig") as file:
        status = [(r.get("status") or "").strip() for r in csv.DictReader(file)]
    out, start = [], None
    for i, s in enumerate([*status, ""]):
        if s == "1" and start is None:
            start = i
        elif s != "1" and start is not None:
            out.append((start + i - 1) / 2)
            start = None
    return out


def stills(folder):
    for i, path in enumerate(sorted(folder.glob("*.jpg"))):
        yield i / 30, lambda path=path: decode_frame(path.read_bytes())


def video(path, fps):
    source, i = cv.VideoCapture(str(path)), 0
    while source.grab():
        yield i / fps, lambda: source.retrieve()[1]
        i += 1


def clips(args):
    """Name, pictures with their times, and labelled moments of every clip."""
    if args.sport == "tennis":
        for name, folder in rallies(args.source):
            yield name, stills(folder), [h / 30 for h in hits(folder)]
        return
    from action_data import basket_labels, basket_rows

    for name, fps in basket_rows(args.source, args.split):
        *_, found = basket_labels(args.source, name, fps)
        path = args.source / "videos" / f"{name}.mp4"
        yield name, video(path, fps), [t / fps for t, *_ in found]


def network(path, sport):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    net = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])

    def run(frames, codes):
        code, logits = action.infer(net, frames, codes)
        if sport == "tennis" and len(logits) == 1:
            # One score for every sport names no court end. Both ends get it.
            logits = np.array([-9, logits[0], -9, logits[0], -9, -9], np.float32)
        return code, logits

    return run


class Beside(Networks):
    """The app with candidate networks watching, none of them in charge."""

    def __init__(self, candidates):
        super().__init__()
        self.candidates = candidates

    def watcher(self, sport):
        self.watches = {n: action.WATCHES[sport]() for n in self.candidates}
        self.seen = {n: [] for n in self.candidates}
        return self, None

    def update(self, image, t, shot, people, ball, _):
        for n, watch in self.watches.items():
            got = watch.update(image, t, shot, people, ball, self.candidates[n])
            self.seen[n].append(got if shot.status == "play" else None)


def replay(args):
    corners = json.loads(args.corners.read_text()) if args.corners else {}
    base = {"sport": args.sport, "camera": "follow", "autoCourt": True}
    if args.sport == "basketball":
        # The shipped example already names the corners of this fixed camera.
        example = json.loads((HERE / "web" / "court-teamtrack.json").read_text())
        base = {**example["config"], "mode": "auto"}
    candidates = {
        name: network(path, args.sport)
        for name, path in (m.split("=", 1) for m in args.model)
    }
    part, parts = map(int, args.part.split("/"))
    nets = Beside(candidates)
    args.output.mkdir(parents=True, exist_ok=True)
    cv.setNumThreads(1)
    for k, (name, pictures, _) in enumerate(clips(args)):
        target = args.output / f"{name}.json"
        if k % parts != part or target.exists():
            continue
        points = {"anchors": corners[name], "autoCourt": False} if corners else {}
        cfg = Settings.from_dict({**base, "fps": args.fps, **points})
        session, frames, due = Session(cfg, nets), [], 0
        for t, picture in pictures:
            if t < due - 1e-6:
                continue
            due = (int(t * args.fps + 1e-6) + 1) / args.fps
            frames.append(session.step(picture(), t))
        record = {
            "format": "sports-vision.court",
            "version": 1,
            "sport": args.sport,
            "config": asdict(cfg),
            "teams": ["A", "B"],
            "source": "file",
            "fps": args.fps,
            "frames": frames,
            "edits": [],
            "notes": [],
            "duration": frames[-1]["t"] + 1 / args.fps,
        }
        target.write_text(json.dumps({"record": record, "seen": nets.seen}))
        print(name, len(frames), flush=True)


def matched(truth, shown, tolerance):
    """Largest number of one-to-one pairs within the tolerance."""
    truth, shown = sorted(truth), sorted(shown)
    i = j = n = 0
    while i < len(truth) and j < len(shown):
        gap = shown[j] - truth[i]
        if abs(gap) <= tolerance + 1e-9:
            n, i, j = n + 1, i + 1, j + 1
        elif gap < 0:
            j += 1
        else:
            i += 1
    return n


def events(records, levels=None):
    """Action times from the shipped history, optionally with other levels."""
    kinds = json.dumps(KINDS[records[0]["sport"]])
    module = (HERE / "web").as_uri()
    levels = json.dumps(dict(zip(("agree", "alone"), levels)) if levels else {})
    done = subprocess.run(
        ["node", "--input-type=module", "-e", EVENTS, module, levels, kinds],
        input="\n".join(json.dumps(r) for r in records),
        capture_output=True,
        text=True,
        check=True,
    )
    return [once(json.loads(line)) for line in done.stdout.splitlines()]


def once(times, apart=0.25):
    """A gap, a pass and a change at one instant are one reading."""
    out = []
    for t in sorted(times):
        if not out or t - out[-1] > apart:
            out.append(t)
    return out


def score(args):
    truth = {name: labels for name, _, labels in clips(args)}
    key = action.WATCHES[args.sport].name
    names = [n for n in truth if (args.output / f"{n}.json").exists()]
    docs = {n: json.loads((args.output / f"{n}.json").read_text()) for n in names}
    levels = {
        name: tuple(map(float, pair.split(":")))
        for name, pair in (v.split("=") for v in args.levels)
    }
    table = {}
    for candidate in ("current", *next(iter(docs.values()))["seen"]):
        records = []
        for n in names:
            record = docs[n]["record"]
            frames = record["frames"]
            if candidate != "current":
                frames = [
                    f if a is None else {**f, key: a or None}
                    for f, a in zip(frames, docs[n]["seen"][candidate], strict=True)
                ]
            records.append({**record, "frames": frames})
        by_match = {}
        for n, shown in zip(names, events(records, levels.get(candidate)), strict=True):
            match = n.split("-")[0] if args.sport == "tennis" else n
            row = by_match.setdefault(match, {"actions": 0, "shown": 0, "matched": 0})
            row["actions"] += len(truth[n])
            row["shown"] += len(shown)
            row["matched"] += matched(truth[n], shown, TOLERANCE[args.sport])
        total = {
            k: sum(r[k] for r in by_match.values())
            for k in ("actions", "shown", "matched")
        }
        table[candidate] = {**total, "matches": by_match}
        wrong = total["shown"] - total["matched"], total["actions"] - total["matched"]
        print(candidate, total, "false", wrong[0], "missed", wrong[1])
    (args.output / "score.txt").write_text(json.dumps(table, indent=1))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(required=True)
    p = sub.add_parser("replay")
    p.add_argument("source", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--model", action="append", default=[], help="name=file")
    p.add_argument("--corners", type=Path, help="JSON of four corners per rally")
    p.add_argument("--fps", type=float, default=25)
    p.add_argument("--part", default="0/1")
    p.set_defaults(run=replay)
    p = sub.add_parser("score")
    p.add_argument("source", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--levels", action="append", default=[], help="name=agree:alone")
    p.set_defaults(run=score)
    for p in sub.choices.values():
        p.add_argument("--sport", default="tennis", choices=list(TOLERANCE))
        p.add_argument("--split", default="test", help="basketball part to replay")
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
