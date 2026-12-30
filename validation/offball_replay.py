"""Serialize the app's matchLedger data without possession or run labels."""
from __future__ import annotations

import argparse
import itertools
import json
import math
import subprocess
import tempfile
import time

import playback
from common import CACHE, HERE, SOCCER, file_hash, guard, load, save
from combinations import variants
from feeds import BASE, games, source

TAG = "offball-replay"
FOLDER = CACHE / TAG


def keys():
    return [k for k in games() if source(k) == "skill"]


def signature():
    return guard(TAG, [
        HERE / "OFF_BALL.md", HERE / "offball_replay.mjs", HERE / "offball_replay.py",
        HERE / "combinations.py", HERE / "playback.py", HERE / "desk.mjs",
        *(SOCCER / "web").glob("*.mjs")])


def inputs(key, arm, rate, observed, app, script):
    capture = playback.path(key, rate, observed)
    doc = load(capture)
    if (doc["version"] != dict(impl=app, inputs=file_hash(BASE / (key + ".json")),
                             runner=file_hash(HERE / "playback.py"), desk=file_hash(HERE / "desk.mjs")) or
            (key, rate, observed) != (doc["key"], doc["rate"], doc["visible"])):
        raise ValueError("app or inputs changed")
    return doc, dict(key=key, arm=arm, app=app, script=script, log=file_hash(capture),
                     positions=file_hash(BASE / (key + ".npz")))


def evaluate(data):
    with tempfile.TemporaryFile(dir=CACHE) as f:
        f.write(json.dumps(data, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode())
        f.seek(0)
        return json.loads(subprocess.check_output(
            ["node", str(HERE / "offball_replay.mjs"), str(SOCCER / "web")], stdin=f, timeout=720))


def check(header, doc, data):
    if header != data["header"] or data["frames"] != doc["counts"]["frames"]:
        raise ValueError("stale replay")
    events = {e["id"]: e for e in doc["events"] if e["type"] == "pass"}
    identified = {q["id"]: q for q in data["legs"]}
    chain = [k for c in data["chains"] for k in c]
    if (len(identified) != len(data["legs"]) or not set(identified) <= set(chain) <= events.keys() or
            len(chain) != len(set(chain))):
        raise ValueError("nonunique pass")
    for q in data["legs"]:
        e = events[q["id"]]
        if q["start"] != e["from"] or not e["t"]-1e-6 <= q["end"] <= e["known"]+1e-6:
            raise ValueError("leg interval changed")
        if q["space"] and not q["move"] or (q["move"] or q["third"]) and not q["valid"]:
            raise ValueError("unobserved reception reported")
        if q["move"]:
            m = q["move"]
            if (not math.isclose(m["metres"], math.dist(m["start"], m["end"]), abs_tol=1e-7) or
                    not math.isclose(abs(m["forward"]), abs(m["start"][0]-m["end"][0]), abs_tol=1e-7)):
                raise ValueError("displacement")
        if q["space"]:
            s = q["space"]
            if not math.isclose(s["gap"] - s["saved"], s["gain"], abs_tol=1e-7):
                raise ValueError("marking distance")
        if q["third"] and (q["third"]["first"] not in identified or q["third"]["run"] < 3 or
                           q["third"]["early"] < 1.5):
            raise ValueError("third player without first leg")
    if doc["rate"] == 10:
        reference = doc["board"]["routes"]
        if len(identified) != len(reference) or any(
                identified[q["id"]]["valid"] != q["valid"] or
                identified[q["id"]]["length"] != q["length"] for q in reference):
            raise ValueError("new ledger differs")
    return data


def read(key, arm, rate, observed, app, script):
    doc, stamp = inputs(key, arm, rate, observed, app, script)
    return doc, check(stamp, doc, load(FOLDER / arm / (key + ".json")))


def replay(key, arm, rate, observed, app, script):
    doc, stamp = inputs(key, arm, rate, observed, app, script)
    dest = FOLDER / arm / (key + ".json")
    if dest.is_file():
        return check(stamp, doc, load(dest))
    meta = load(BASE / (key + ".json"))
    legs, chains, count = [], [], 0
    for half, stream in itertools.groupby(playback.observations(meta, rate, observed), lambda f: f["scene"]):
        events = [e for e in doc["events"] if e["scene"] == half]
        data = playback.record(meta, rate, list(stream), events)
        count += len(data["frames"])
        part = evaluate(data)
        del data
        legs.extend(part["legs"])
        chains.extend(part["chains"])
    out = check(stamp, doc, dict(header=stamp, legs=legs, chains=chains, frames=count))
    save(dest, out)
    return out


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("games", nargs="*")
    args = cli.parse_args()
    script, app = signature(), playback.versions()
    t = time.monotonic()
    for key in args.games or keys():
        if key not in keys():
            raise ValueError("unknown match")
        for variant in variants(key):
            logged = replay(key, *variant, app, script)
            print(key, variant[0], logged["frames"], len(logged["legs"]),
                  round(time.monotonic() - t, 2), flush=True)
    if (script, app) != (signature(), playback.versions()):
        raise ValueError("code changed")

