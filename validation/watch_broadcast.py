"""Record when analysis reached the viewer, independently of the event timestamp.
Accepts a local match and optionally the settings or credit of a previous analysis.
Never imports its edits, events, marks, final, or player IDs.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from time import monotonic

from common import SOCCER, file_hash, load

sys.path.insert(0, str(SOCCER / "tools"))
from analyze import EventFeed
from football.analysis import run


def encode(data):
    return json.dumps(
        data, sort_keys=True, allow_nan=False, ensure_ascii=False, separators=(",", ":")
    )


class Delivery:
    """An append-only journal of the same snapshots consumed by the local UI."""

    def __init__(self, stream, ledger):
        self.stream = stream
        self.ledger = EventFeed(ledger)
        self.changed = {}
        self.start = monotonic()
        self.steps = 0
        self.count = 0
        self.report_at = 0
        self.prefix = hashlib.sha256()

    def __call__(self, doc):
        self.ledger.update(doc)
        frames = doc["frames"]
        size = len(frames)
        if size < self.count:
            raise ValueError("Analysis shrank")
        for frame in frames[self.count :]:
            self.prefix.update(encode(frame).encode())
        at = frames[-1]["t"] if size else doc["settings"]["start"]
        wall = round(monotonic() - self.start, 4)
        delta = {}
        for k, v in doc.items():
            if k == "frames":
                continue
            value = encode(v)
            if self.changed.get(k) != value:
                self.changed[k] = value
                delta[k] = v
        self.stream.write(
            encode({"at": at, "wall": wall, "size": size, "delta": delta}) + "\n"
        )
        self.count = size
        self.steps += 1
        if at >= self.report_at or doc["complete"]:
            self.stream.flush()
            print(
                "at",
                at,
                "frames",
                size,
                "events",
                len(doc["events"]),
                "wall",
                wall,
                "deliveries",
                self.steps,
                flush=True,
            )
            self.report_at = at + 60

    def verify(self, doc):
        h = hashlib.sha256()
        for f in doc["frames"]:
            h.update(encode(f).encode())
        return h.digest() == self.prefix.digest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path)
    parser.add_argument("output_dir", type=Path)
    parser.add_argument(
        "--settings",
        type=Path,
        required=True,
        help="Settings object or previous app record",
    )
    parser.add_argument("--profile", type=Path)
    parser.add_argument("--from-second", type=float)
    parser.add_argument("--until", type=float)
    parser.add_argument("--cpu", action="store_true")
    args = parser.parse_args()
    out = args.output_dir
    settings = load(args.settings)
    config = dict(settings.get("settings", settings))
    if args.from_second is not None:
        config["start"] = args.from_second
    if args.until is not None:
        config["end"] = args.until
    sources = sorted((SOCCER / "src/football").glob("*.py")) + [
        SOCCER / "tools/analyze.py"
    ]
    inputs = {str(p.relative_to(SOCCER)): file_hash(p) for p in sources}
    inputs.update(
        runner=file_hash(Path(__file__)),
        video=file_hash(args.input),
        profile=file_hash(args.profile) if args.profile else None,
        config=config,
        cpu=args.cpu,
    )
    out.mkdir(parents=True, exist_ok=False)
    (out / "inputs.json").write_text(encode(inputs) + "\n")
    with (
        (out / "delivery.ndjson").open("x") as publish,
        (out / "ledger.ndjson").open("x") as ledger,
    ):
        receiver = Delivery(publish, ledger)
        doc = run(
            args.input, config, progress=receiver, profile=args.profile, cpu=args.cpu
        )
    if "credit" in settings:
        doc["credit"] = settings["credit"]
    result = out / "output.json"
    result.write_text(encode(doc) + "\n")
    stable = receiver.verify(doc)
    stats = {
        "sha256": file_hash(result),
        "complete": doc["complete"],
        "frames": len(doc["frames"]),
        "events": len(doc["events"]),
        "deliveries": receiver.steps,
        "stableFrames": stable,
        "elapsed": doc["elapsed"],
        "summary": doc["summary"],
    }
    (out / "run.json").write_text(encode(stats) + "\n")
    print(encode(stats), flush=True)
    if not doc["complete"] or not stable:
        raise SystemExit("Incomplete or revisited frames")


if __name__ == "__main__":
    main()
