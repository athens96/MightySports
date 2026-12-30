"""Prepare observation-only inputs for watch_hoops.mjs from acb_source.py."""

import argparse
import gzip
import json
import os
import tempfile
from pathlib import Path

import acb
import numpy as np
from common import load


def convert(src, sides, cell, target):
    """Emit independent stretches. Never join play across a missing raw tick."""
    hz, visible = acb.CELLS[cell]
    if target.exists():
        raise FileExistsError(target)
    with np.load(src, allow_pickle=False) as arrays:
        t, p, b = (arrays[key] for key in ("t", "p", "b"))
    grid = acb.replay_grid(t, hz)
    count = 0
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        path = Path(tmp) / "input.gz"
        with (
            path.open("xb") as raw,
            gzip.GzipFile(
                filename="", fileobj=raw, mode="wb", compresslevel=1, mtime=0
            ) as output,
        ):
            output.write(b"[")
            for start, end in acb.stretches(t, b):
                idx = np.flatnonzero(grid[start:end]) + start
                if not len(idx):
                    continue
                period = int(t[idx[0], 1])
                attack = sides.get(str(period))
                if attack not in (-1, 1):
                    raise ValueError(f"missing attack direction for period {period}")
                obs = acb.positions(p[idx], b[idx], visible)
                frames = acb.make_frames(period, t[idx], *obs)
                part = {
                    "sport": "basketball",
                    "config": {"attack": attack, "fps": hz},
                    "source": "coordinates",
                    "fps": hz,
                    "frames": frames,
                    "teams": ["A", "B"],
                    "edits": [],
                    "duration": frames[-1]["t"],
                }
                if count:
                    output.write(b",")
                output.write(
                    json.dumps(part, allow_nan=False, separators=(",", ":")).encode()
                )
                count += len(frames)
            output.write(b"]")
        if not count or count != np.count_nonzero(grid & (b[:, 3] >= 0)):
            raise ValueError("incomplete tracking grid")
        os.link(path, target)
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for key in acb.fixtures():
        directions = load(acb.DIRECTIONS / f"{key}.json")
        for mode in acb.CELLS:
            dest = args.out / f"{key}-{mode}.json.gz"
            n = convert(acb.TRACK / f"{key}.npz", directions, mode, dest)
            print(dest.name, n, flush=True)
