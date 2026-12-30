"""Clock-aligned live style review, independent of all provider labels."""
from __future__ import annotations

import argparse
from itertools import groupby
import json
import subprocess
import tempfile
import time

from common import CACHE, HERE, SOCCER, file_hash, load, save
from feeds import BASE, games, source
from playback import observations, path, record, versions

TAG = "style-clock"


def predict(key, observed, revision):
    start = time.monotonic()
    meta = load(BASE / f"{key}.json")
    runner = HERE / "style_clock.mjs"
    events = path(key, 10, observed)
    destination = CACHE / TAG / f"{key}-{'seen' if observed else 'all'}.json"
    version = dict(engine=revision, runner=file_hash(runner), events=file_hash(events),
                   playback=file_hash(HERE / "playback.py"), adapter=file_hash(HERE / "style_clock.py"),
                   source=file_hash(BASE / f"{key}.npz"))
    if destination.is_file():
        if load(destination)["version"] != version:
            raise ValueError("stale style trace")
        return
    original = load(events)
    if original["version"]["impl"] != revision or meta["source"] != "skill":
        raise ValueError("wrong trace")
    measured = []
    checks = []
    menu = None
    for half, stream in groupby(observations(meta,10,observed), lambda f:f["scene"]):
        game = record(meta,10,list(stream),[e for e in original["events"] if e["scene"]==half])
        with tempfile.TemporaryFile(dir=CACHE) as file:
            file.write(json.dumps(game,allow_nan=False,ensure_ascii=False,separators=(",",":")).encode("utf8"))
            total = sum(f["t"].is_integer() for f in game["frames"])
            del game
            file.seek(0)
            doc = json.loads(subprocess.check_output(["node",str(runner),str(SOCCER/"web")],stdin=file,timeout=600))
        if len(doc["frames"]) != total or menu and menu != doc["menu"]:
            raise ValueError("incomplete tactical review")
        menu = doc["menu"]
        print("trace",key,observed,half,total,len(doc["checks"]),round(time.monotonic()-start,2),flush=True)
        measured.extend(doc["frames"])
        checks.extend(doc["checks"])
    save(destination,dict(key=key,version=version,observed=observed,menu=menu,frames=measured,checks=checks))


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("keys", nargs="*")
    args = cli.parse_args()
    available = [k for k in games() if source(k) == "skill"]
    rev = versions()
    for key in args.keys or available:
        if key not in available:
            raise ValueError("unexpected match")
        for flag in (True,False):
            predict(key,flag,rev)

