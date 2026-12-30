"""Compare left/right calls after masking keepers and all direction labels.

This assesses orientation, not intent. Keep complete and detected-only
coordinates as paired treatments, never additional matches. Two synthetic
crops stress missing players. No pan, detector or position accuracy is implied.
"""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import subprocess
from common import HERE, SOCCER, file_hash, load
from feeds import BASE, games


def engine():
    inputs = [
        HERE / "watch_orientation.mjs",
        HERE / "watch_orientation.py",
        SOCCER / "web/orientation.mjs",
        SOCCER / "web/match.mjs",
    ]
    return hashlib.sha256("".join(map(file_hash, inputs)).encode()).hexdigest()


def score(output, directions):
    totals = Counter(updates=output["updates"], unknown=output["unknown"])
    periods = output["byPeriod"]
    if set(periods) != {"전반", "후반"} or len(directions) != 2:
        raise ValueError("expected two labelled halves")
    for half, d in zip(("전반", "후반"), directions, strict=True):
        if d not in (-1, 1):
            raise ValueError("invalid direction")
        row = periods[half]
        shown = row["left"] + row["right"]
        if shown + row["wait"] != row["observations"]:
            raise ValueError("missing observations")
        wrong = row["left" if d == 1 else "right"]
        totals.update(
            observations=row["observations"],
            shown=shown,
            wrong=wrong,
            switches=row["switches"],
            halves=1,
            covered=int(shown > 0),
            flipped=int(wrong > 0),
        )
    if totals["updates"] != totals["observations"] + totals["unknown"]:
        raise ValueError("missing frames")
    return totals


def evaluate(root, out, belmont=None):
    by_group = defaultdict(Counter)
    stamp = engine()
    out.mkdir(exist_ok=True)
    ids = sorted([k for k in games() if k.isdecimal()])
    cases = []
    for key in ["M1", "M2", *games()]:
        source = "skill" if key in ids else "metrica" if key.startswith("M") else "dfl"
        split = "dev" if key in ["M1", "M2", *ids[:10]] else "check"
        for version in ["all", "observed"] if key in ids else ["all"]:
            cases.append(
                (key, source, split, version, root / f"{key}-10-{version}.json.gz")
            )
    if belmont:
        cases.append(("belmont", "broadcast", "dev", "video", belmont))
    trials = []
    for key, source, split, version, path in cases:
        result_path = out / f"{key}-{version}.json"
        run = dict(code=stamp, input=file_hash(path))
        if not result_path.exists():
            args = ["node", str(HERE / "watch_orientation.mjs"), str(path)]
            if version == "all":
                args.append("--crop")
            report = json.loads(subprocess.check_output(args, timeout=300))
            result = dict(stamp=run, measurements=report)
            with result_path.open("x") as f:
                json.dump(result, f)
        else:
            result = load(result_path)
            if result["stamp"] != run:
                raise ValueError(f"source mismatch {result_path}")
        # Only now open the answer key. Belmont direction was inspected at
        # video times 1019.6 and 2874.4 on the same fixed camera.
        directions = (
            [1, -1] if version == "video" else load(BASE / f"{key}.json")["directions"]
        )
        counts = {}
        for trial, output in result["measurements"].items():
            c = score(output, directions)
            counts[trial] = dict(c)
            for part in (source, split):
                by_group[part + "/" + version + "/" + trial].update(c)
        trials.append(
            dict(
                key=key,
                source=source,
                split=split,
                arm=version,
                directions=directions,
                scores=counts,
            )
        )
        print(
            key, version, counts["full"]["shown"], counts["full"]["wrong"], flush=True
        )
    if engine() != stamp:
        raise ValueError("implementation changed during evaluation")
    with (out / "summary.json").open("x") as f:
        json.dump(
            dict(code=stamp, totals=by_group, trials=trials),
            f,
            indent=2,
            sort_keys=True,
        )


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("records", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--belmont", type=Path)
    args = ap.parse_args()
    evaluate(args.records, args.out, args.belmont)
