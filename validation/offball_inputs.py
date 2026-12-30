"""Fixed-input perturbations, never read the event files in this process."""
from __future__ import annotations

import argparse
from itertools import groupby
import json
import subprocess
import tempfile
import time

from common import HERE, CACHE, SOCCER, guard, file_hash, load, save
from feeds import BASE
import offball_replay as origin
import counter_board as desk
import playback

TAG = "offball-input"
FOLDER = CACHE / TAG
GROUPS = {True: ("wide", "long"), False: ("completeLong",)}


def version():
    return guard(TAG, [HERE / file for file in (
        "OFF_BALL_INPUT.md", "OFF_BALL.md", "offball_inputs.py", "offball_replay.py",
        "offball_replay.mjs", "counter_board.py", "options.mjs", "playback.py")])


def signature(key, direct, revision):
    return dict(key=key, visible=direct, code=revision, app=playback.versions(), desk=desk.version(),
                traces=[file_hash(desk.target(key, arm)) for arm in GROUPS[direct]])


def path(key, direct):
    return FOLDER / (key + ("-direct" if direct else "-full") + ".json")


def observed_options(data):
    if data["events"]:
        raise ValueError("events supplied to live candidates")
    with tempfile.TemporaryFile(dir=CACHE) as f:
        f.write(json.dumps(data, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode())
        f.seek(0)
        return json.loads(subprocess.check_output(
            ["node", str(HERE / "options.mjs"), str(SOCCER / "web")], stdin=f, timeout=720))


def checked(item, stamp):
    if (item["stamp"] != stamp or set(item["ledgers"]) != set(GROUPS[stamp["visible"]])
            or len(item["decisions"]) + item["outside"] != item["owners"]):
        raise ValueError("stale options")
    for arm in GROUPS[stamp["visible"]]:
        ledger = item["ledgers"][arm]
        doc = dict(events=ledger["events"], counts=dict(frames=item["frames"]), rate=None)
        origin.check(stamp, doc, ledger)
    return item


def read(key, direct, revision):
    return checked(load(path(key, direct)), signature(key, direct, revision))


def acquire(key, direct, revision):
    stamp = signature(key, direct, revision)
    arms = GROUPS[direct]
    meta = load(BASE / (key + ".json"))
    events, ledgers = {}, {}
    times, owners = None, None
    for arm in arms:
        if desk.trial(arm) != (direct, 10):
            raise ValueError("invalid input arm")
        trace = desk.read(key, arm, stamp["desk"])
        seq = [(r[0], r[1]) for r in trace["rows"]]
        if times is not None and (seq != times or owners != trace["owners"]):
            raise ValueError("reused decision grid changed")
        events[arm] = trace["events"]
        owners, times = trace["owners"], seq
        ledgers[arm] = dict(header=stamp, frames=len(times), events=events[arm], chains=[], legs=[])
        del trace
    output, seen = [], []
    outside = 0
    frames = playback.observations(meta, 10, direct)
    for half, rows in groupby(frames, lambda f: f["scene"]):
        part = list(rows)
        ids = []
        for f in part:
            f["owner"] = playback.identified(f["p"], f["b"][4:] or None, desk.g.R5, .25)
            seen.append((half, round(f["t"] * 10)))
            if f["owner"] is not None:
                actor, = (p for p in f["p"] if p[0] == f["owner"])
                # ownerOf uses the desk's pointOnPitch check, unlike the raw contact candidate.
                if 0 <= actor[7] <= 105 and 0 <= actor[8] <= 68:
                    ids.append([half, f["t"], f["owner"]])
                else:
                    outside += 1
        data = playback.record(meta, 10, part, [])
        choices = observed_options(data)
        if [r[:3] for r in choices] != ids:
            raise ValueError("missing live decisions")
        output.extend(choices)
        for arm in arms:
            data["events"] = [e for e in events[arm] if e["scene"] == half]
            result = origin.evaluate(data)
            for col in ("chains", "legs"):
                ledgers[arm][col].extend(result[col])
        del data, part
    if seen != times:
        raise ValueError("missing samples")
    doc = dict(stamp=stamp, frames=len(times), owners=owners, outside=outside, decisions=output, ledgers=ledgers)
    save(path(key, direct), checked(doc, stamp))


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("keys", nargs="*")
    args = cli.parse_args()
    rev = version()
    t = time.monotonic()
    if desk.g.R5 != 1.55:
        raise ValueError("different contact radius")
    for key in args.keys or origin.keys():
        if key not in origin.keys():
            raise ValueError("unknown match")
        for direct in GROUPS:
            if not path(key, direct).exists():
                acquire(key, direct, rev)
            data = read(key, direct, rev)
            print(key, direct, data["frames"], data["owners"], round(time.monotonic()-t, 1), flush=True)
            del data
    if rev != version():
        raise ValueError("code changed")

