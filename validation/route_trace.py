"""Collect verified event IDs for tactical signals without reading comparison labels."""
from __future__ import annotations

import argparse
from collections import Counter
import json
import subprocess
import tempfile
import time

import numpy as np

from common import CACHE, HERE, SOCCER, file_hash, guard, load, save
from feeds import BASE
import counter_board as b
import counter_score as c
import playback

TAG = "tactic-evidence"
PASS = ("wing", "escape", "switch", "keeper", "direct", "giveGo", "tiki")
PRESS = ("counterpress", "high")
KINDS = PASS + PRESS


def version():
    return guard(TAG, [HERE / name for name in (
        "ROUTES.md", "route_trace.py", "route_trace.mjs", "counter_board.py",
        "counter_score.py", "playback.py")] + sorted((SOCCER / "web").glob("*.mjs")))


def path(key, arm):
    return CACHE / TAG / arm / (key + ".json")


def signature(key, arm, revision):
    return dict(engine=revision, trace=file_hash(b.target(key, arm)), arm=arm, key=key)


def queries(data):
    menu = data["menu"]
    d = c.decode(data["rows"], menu)
    selected = [menu.index(k) for k in KINDS]
    probes = {1: [], 2: []}
    counts = Counter()
    for i in np.flatnonzero(d["eligible"][:, :, selected].any(axis=(1, 2))):
        scene, tick, home, away = data["rows"][i]
        entries = []
        for side, r in enumerate((home, away)):
            signals = [(k, int(d["top"][i, side, j]) + int(d["only"][i, side, j]))
                       for k, j in zip(KINDS, selected, strict=True) if d["eligible"][i, side, j]]
            if signals:
                entries.append([c.SIDES[side], r[4], signals])
                for kind, rank in signals:
                    counts.update([(kind, n) for n in range(rank + 1)])
        probes[scene].append((tick, entries))
    return probes, counts


def replay(key, arm, revision, engine):
    data = b.read(key, arm, engine)
    frames, expected = queries(data)
    meta = load(BASE / (key + ".json"))
    visible, hz = b.trial(arm)
    observed = playback.observations(meta, hz, visible)
    sumrows = Counter(r[0] for r in data['rows'])
    found = Counter()
    evidence = []
    for scene in (1, 2):
        rows = []
        for row in observed:
            if row["scene"] != scene:
                raise ValueError("wrong half")
            if arm not in b.REAL:
                row["owner"] = playback.identified(row["p"], row["b"][4:] or None, b.g.R5, .25)
            rows.append(row)
            if len(rows) == sumrows[scene]:
                break
        if len(rows) != sumrows[scene]:
            raise ValueError("truncated frame set")
        game = playback.record(meta, hz, rows, [e for e in data["events"] if e["scene"] == scene])
        with tempfile.TemporaryFile(dir=CACHE) as stream:
            stream.write(json.dumps(dict(game=game, probes=frames[scene]),
                                    ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode())
            stream.seek(0)
            series = json.loads(subprocess.check_output(
                ["node", str(HERE / "route_trace.mjs"), str(SOCCER / "web")],
                stdin=stream, timeout=1200))
        wanted = [[t, side, k, r] for t, pair in frames[scene] for side, _, tags in pair for k, r in tags]
        if [r[:4] for r in series] != wanted:
            raise ValueError("missing signals")
        for tick, side, kind, rank, chain, *press in series:
            if kind in PASS:
                if press or not chain or len(chain) != len(set(chain)):
                    raise ValueError("ambiguous route")
            elif not press or chain or len(set(press[1])) != len(press[1]) or len(press[1]) < 2:
                raise ValueError("invalid pressure")
            found.update([(kind, n) for n in range(rank + 1)])
            evidence.append([scene, tick, side, kind, rank, chain, *press])
        del game, rows
    if next(observed, None) is not None or found != expected:
        raise ValueError("unexpected end")
    return dict(version=signature(key, arm, revision), key=key, arm=arm,
                times=sum(map(len, frames.values())), evidence=evidence, frames=len(data["rows"]))


def read(key, arm, revision):
    out = load(path(key, arm))
    if out["version"] != signature(key, arm, revision):
        raise ValueError("stale data")
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--arm", choices=b.ARMS, action="append")
    parser.add_argument("keys", nargs="*")
    args = parser.parse_args()
    games = args.keys or b.keys()
    if not set(games) <= set(b.keys()):
        raise ValueError("unknown input")
    start = time.monotonic()
    rev = version()
    engine = b.version()
    for arm in args.arm or b.ARMS:
        for key in games:
            target = path(key, arm)
            if not target.exists():
                save(target, replay(key, arm, rev, engine))
            result = read(key, arm, rev)
            print(key, arm, result["times"], len(result["evidence"]),
                  round(time.monotonic() - start, 2), flush=True)
    if (rev, engine) != (version(), b.version()):
        raise ValueError("engine changed")


if __name__ == "__main__":
    main()

