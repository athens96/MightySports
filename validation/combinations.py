"""Save tactical cards without access to event labels."""
from __future__ import annotations

import argparse
from itertools import groupby
import json
from pathlib import Path
import subprocess
import tempfile
import time

from common import CACHE, HERE, SOCCER, load, save, file_hash, guard
from feeds import BASE, games, source
from playback import observations, path, record, versions
from desk_batch import group

TAG = "combinations"
FOLDER = CACHE / TAG


def covered():
    return [k for k in games() if source(k) in ("skill","metrica")]


def variants(key):
    for hz in (10,5):
        for visible in ((True,False) if source(key)=="skill" else (False,)):
            yield group(key,hz,visible),hz,visible


def signature():
    return guard(TAG,[Path(__file__), HERE/"COMBINATIONS.md", HERE/"combinations.mjs", HERE/"playback.py",
                      HERE/"feeds.py", HERE/"desk_batch.py", *(SOCCER/"web").glob("*.mjs")])


def result(key, hz, visible, revision, edition):
    where = path(key,hz,visible)
    accepted = load(where)
    version = accepted["version"]
    if (version["impl"] != revision or version["inputs"] != file_hash(BASE/(key+".json"))
            or version["runner"] != file_hash(HERE/"playback.py")
            or (accepted["key"], accepted["rate"], accepted["visible"]) != (key,hz,visible)):
        raise ValueError("incompatible pass log")
    meta = load(BASE/(key+".json"))
    stamp = dict(app=revision, runner=edition, events=file_hash(where), xy=file_hash(BASE/(key+".npz")))
    tag = group(key,hz,visible)
    dest = FOLDER/tag/(key+".json")
    if dest.is_file():
        if load(dest)["stamp"]!=stamp:
            raise ValueError("stale combinations")
        return
    cards = []
    frames = 0
    for half, obs in groupby(observations(meta,hz,visible),lambda f:f["scene"]):
        part = [e for e in accepted["events"] if e["scene"]==half]
        data = record(meta,hz,list(obs),part)
        frames += len(data["frames"])
        with tempfile.TemporaryFile(dir=CACHE) as stream:
            stream.write(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode())
            del data
            stream.seek(0)
            output = subprocess.check_output(["node",str(HERE/"combinations.mjs"),str(SOCCER/"web")],
                                             stdin=stream,timeout=480)
            rows=json.loads(output)
            if any(q["scene"]!=half for q in rows):
                raise ValueError("half changed during replay")
            cards.extend(rows)
    if accepted["counts"]["frames"]!=frames:
        raise ValueError("frame mismatch")
    seen = [v for r in cards for v in r["passes"]]
    if len(seen)!=len(set(seen)):
        raise ValueError("overlapping cards")
    save(dest, dict(stamp=stamp, key=key, tag=tag, cards=cards))


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("keys",nargs="*")
    opts=cli.parse_args()
    revision,edition=versions(),signature()
    start=time.monotonic()
    for key in opts.keys or covered():
        if key not in covered():
            raise ValueError("missing match")
        for tag,hz,visible in variants(key):
            result(key,hz,visible,revision,edition)
            print("captured",key,tag,round(time.monotonic()-start,1),flush=True)

