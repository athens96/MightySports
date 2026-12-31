"""Compare action models with the ball rule on the same match videos.

`replay` sends every picture of a labelled clip through the app once. The ball
rule alone and with each candidate network then share the same players, ball and
court. `score` turns the records into events with the shipped history and
matches them one to one with the labels. Run with PYTHONPATH at the MightySports
directory. The replay verifies input identity but never passes labels to the models.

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
from tools.court_training import action_cache as cache

HERE = Path(__file__).resolve().parents[2]
TOLERANCE = {"tennis": 0.2, "basketball": 0.5}
KINDS = {"tennis": ["stroke", "serve"], "basketball": ["pass", "change", "shot"]}
EVENTS = """
import { createInterface } from 'node:readline'
const [web, levels, list] = process.argv.slice(1)
const kinds = JSON.parse(list)
const { chronicle, inspectCourt } = await import(web + '/court-analysis.mjs')
const { swingLevels } = await import(web + '/court-tennis.mjs')
const { releaseLevels } = await import(web + '/court-hoops.mjs')
Object.assign(swingLevels, JSON.parse(levels))
Object.assign(releaseLevels, JSON.parse(levels))
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const { events } = inspectCourt(chronicle(line))
    const timed = new Map()
    for (const e of events) {
      // A promoted gap still has no measured release time. A shot and
      // a transfer from the same hand at the same instant count once.
      if (kinds.includes(e.kind) && !e.gap) timed.set([e.scene, e.id, e.t].join('/'), e.t)
    }
    console.log(JSON.stringify([...timed.values()].sort((a,b) => a-b)))
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
    break
  }
}
"""


def rallies(source):
    found = sorted(path for path in source.glob("game*/Clip*") if path.is_dir())
    if not found:
        raise ValueError("game번호/Clip번호/Label.csv 구조의 자료가 필요합니다.")
    for folder in found:
        game = int(folder.parent.name[4:])
        yield f"{game:02}-{int(folder.name[4:]):02}", folder


def _rows(folder):
    path = folder / "Label.csv"
    if not path.is_file():
        raise ValueError(f"{path} 정답 파일이 없습니다.")
    with path.open(encoding="utf-8-sig") as file:
        rows = list(csv.DictReader(file))
    if not rows or any(not (row.get("status") or "").strip() for row in rows):
        raise ValueError(f"{path}의 동작 표시를 확인하세요.")
    return rows


def hits(folder):
    return _hit_times(_rows(folder))


def _hit_times(rows):
    """Middle of every consecutive run of status 1, in stills."""
    status = [row["status"].strip() for row in rows]
    out, start = [], None
    for i, s in enumerate([*status, ""]):
        if s == "1" and start is None:
            start = i
        elif s != "1" and start is not None:
            out.append((start + i - 1) / 2)
            start = None
    return out


def stills(files):
    for i, path in enumerate(files):
        yield i / 30, lambda path=path: decode_frame(path.read_bytes())


def video(path, fps):
    source = cv.VideoCapture(str(path))
    try:
        count = int(source.get(cv.CAP_PROP_FRAME_COUNT))
        if not source.isOpened() or count <= 0:
            raise ValueError(f"{path} 영상 표본이 없습니다.")
        for i in range(count):
            if not source.grab():
                raise ValueError(f"{path} 영상이 {i}번째 표본에서 끊겼습니다.")
            yield i / fps, lambda: source.retrieve()[1]
    finally:
        source.release()


def clips(args):
    """Identify labels and media by content, not by a reused clip name."""
    if args.sport == "tennis":
        for name, folder in rallies(args.source):
            rows = _rows(folder)
            files = sorted(folder.glob("*.jpg"))
            if len(files) != len(rows) or any(
                "file name" in row and row["file name"] != p.name
                for p, row in zip(files, rows)
            ):
                raise ValueError(f"{name} 영상과 정답 목록이 다릅니다.")
            labels = [h / 30 for h in _hit_times(rows)]
            inputs = [
                cache.digest(folder / "Label.csv"),
                *(cache.digest(p) for p in files),
            ]
            yield name, stills(files), labels, cache.signature(inputs)
        return
    from tools.court_training.action_data import basket_labels, basket_rows

    for name, fps in basket_rows(args.source, args.split):
        if not name or Path(name).name != name or not 0 < fps <= 1000:
            raise ValueError("농구 구간 이름과 영상 속도를 확인하세요.")
        *_, found = basket_labels(args.source, name, fps)
        path = args.source / "videos" / f"{name}.mp4"
        labels = [float(t / fps) for t, *_ in found]
        yield (
            name,
            video(path, fps),
            labels,
            cache.signature([cache.digest(path), fps, labels]),
        )


def dataset(args):
    records = {}
    inputs = {}
    for name, pictures, labels, identity in clips(args):
        if name in records:
            raise ValueError(f"{name} 구간이 중복되었습니다.")
        records[name] = pictures, labels
        inputs[name] = identity
    if not inputs:
        raise ValueError("평가할 영상 구간이 없습니다.")
    return records, {"sport": args.sport, "split": args.split, "inputs": inputs}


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
        self.scores = {}
        return self, None

    def update(self, image, t, shot, people, ball, _):
        for n, watch in self.watches.items():
            got = watch.update(image, t, shot, people, ball, self.candidates[n])
            self.scores[n] = got if shot.status == "play" else None


def named(values):
    result = {}
    for item in values:
        name, _, value = item.partition("=")
        if not name.strip() or not value or name in result or name == "current":
            raise ValueError(f"후보 이름과 값을 확인하세요. {item}")
        result[name] = value
    return result


def implementation(sport):
    from football.pose import available

    from courts import hoop, overhead, racket, weights

    # The pinned detectors already verify their own weights on discovery.
    # Include their availability because a missing model changes the baseline.
    active = sorted(available())
    if weights.installed(sport):
        active.append(sport)
    for plugin in [racket] if sport == "tennis" else [hoop, overhead]:
        if plugin.installed():
            active.append(plugin.__name__)
    files = sorted((HERE / "courts").glob("*.py"))
    files.extend(
        [
            Path(__file__),
            HERE / "web" / "court-geometry.json",
            HERE / "soccer-vision/src/football/pose.py",
        ]
    )
    return cache.signature([active, [cache.digest(p) for p in files]])


def replay(args):
    part, parts = map(int, args.part.split("/"))
    if not 0 <= part < parts:
        raise ValueError("분할 번호는 0부터 전체 개수 미만이어야 합니다.")
    models = named(args.model)
    batch, inputs = dataset(args)
    corners = json.loads(args.corners.read_text()) if args.corners else None
    if corners is not None and (
        not isinstance(corners, dict) or set(corners) != set(batch)
    ):
        raise ValueError("전체 구간의 기준점 네 곳을 확인하세요.")
    base = {"sport": args.sport, "camera": "follow", "autoCourt": True}
    if args.sport == "basketball":
        # The shipped example already names the corners of this fixed camera.
        example = json.loads((HERE / "web" / "court-teamtrack.json").read_text())
        base = {**example["config"], "mode": "auto"}
    configs = {}
    for name in batch:
        points = {"anchors": corners[name], "autoCourt": False} if corners else {}
        cfg = Settings.from_dict({**base, "fps": args.fps, **points})
        if corners and not cfg.anchors:
            raise ValueError(f"{name} 기준점 네 곳이 필요합니다.")
        configs[name] = cfg
    settings = {
        "fps": args.fps,
        "config": {n: asdict(c) for n, c in configs.items()},
        "models": {n: cache.digest(Path(p)) for n, p in models.items()},
        "implementation": implementation(args.sport),
    }
    args.output.mkdir(parents=True, exist_ok=True)
    run = cache.manifest(args.output, inputs, settings)
    nets = None
    cv.setNumThreads(1)
    for k, (name, (pictures, _)) in enumerate(batch.items()):
        if k % parts != part:
            continue
        target = args.output / f"{name}.json"
        if target.exists():
            cache.load_clip(target, run)
            continue
        if nets is None:
            nets = Beside({n: network(path, args.sport) for n, path in models.items()})
        cfg = configs[name]
        session, frames, due = Session(cfg, nets), [], 0
        seen = {n: [] for n in models}
        for t, picture in pictures:
            if t < due - 1e-6:
                continue
            due = (int(t * args.fps + 1e-6) + 1) / args.fps
            image = picture()
            if image is None:
                raise ValueError(f"{name} {t}초 화면을 읽을 수 없습니다.")
            nets.scores = {}
            frames.append(session.step(image, t))
            # Overhead frames bypass action readers. Still keep one slot
            # per picture, so subsequent scores never shift to another time.
            for n, values in seen.items():
                values.append(nets.scores.get(n))
        if not frames:
            raise ValueError(f"{name} 영상 표본이 없습니다.")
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
        cache.save_clip(target, run, record, seen)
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
    if (
        not records
        or len({r.get("sport") for r in records}) != 1
        or records[0].get("sport") not in KINDS
    ):
        raise ValueError("같은 종목의 평가 기록이 필요합니다.")
    kinds = json.dumps(KINDS[records[0]["sport"]])
    module = (HERE / "web").as_uri()
    levels = json.dumps(dict(zip(("agree", "alone"), levels)) if levels else {})
    done = subprocess.run(
        ["node", "--input-type=module", "-e", EVENTS, module, levels, kinds],
        input="\n".join(json.dumps(r, allow_nan=False) for r in records),
        capture_output=True,
        text=True,
        check=False,
    )
    rows = done.stdout.splitlines()
    if done.returncode or len(rows) != len(records):
        raise ValueError(
            f"{len(rows) + 1}번째 평가 기록을 확인하세요. {done.stderr.strip()}"
        )
    return [json.loads(line) for line in rows]


def score(args):
    batch, inputs = dataset(args)
    run = cache.manifest(args.output, inputs)
    truth = {name: labels for name, (_, labels) in batch.items()}
    key = action.WATCHES[args.sport].name
    names = list(truth)
    candidates = run["settings"]["models"]
    levels = {}
    for name, pair in named(args.levels).items():
        agree, alone = map(float, pair.split(":"))
        if name not in candidates or not 0 <= agree <= alone <= 1:
            raise ValueError(f"{name} 후보와 점수 기준을 확인하세요.")
        levels[name] = (agree, alone)
    docs = {n: cache.load_clip(args.output / f"{n}.json", run) for n in names}
    table = {}
    for candidate in ("current", *candidates):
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
    cache.write(args.output / "score.txt", table)
    for candidate, row in table.items():
        wrong = row["shown"] - row["matched"], row["actions"] - row["matched"]
        print(
            candidate,
            {k: v for k, v in row.items() if k != "matches"},
            "false",
            wrong[0],
            "missed",
            wrong[1],
        )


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
    try:
        args.run(args)
    except (ValueError, OSError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
