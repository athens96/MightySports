"""Replay the tactics desk against real games. No event reference input."""
from __future__ import annotations
import argparse
import collections
import itertools
import json
import subprocess
import tempfile
import time
from pathlib import Path

from common import CACHE,HERE,SOCCER,file_hash,load,save
from feeds import BASE,games,source
from playback import observations,record,path,versions

TARGET=CACHE/"shapes"


def run(key,visible,rev):
    start=time.monotonic()
    dest=TARGET/(key+("-observed" if visible else "-all")+".json")
    player=path(key,10,visible)
    version=dict(impl=rev,adapter=file_hash(Path(__file__)),runner=file_hash(HERE/"shape_runner.mjs"),events=file_hash(player))
    if dest.exists():
        if load(dest)["version"]!=version:
            raise ValueError("stale shape analysis")
        return
    meta=load(BASE/(key+".json"))
    flags=load(player)
    if flags["version"]["impl"]!=rev:
        raise ValueError("different build")
    report=collections.defaultdict(list)
    for half,rows in itertools.groupby(observations(meta,10,visible),lambda f:f["scene"]):
        data=record(meta,10,list(rows),[e for e in flags["events"]if e["scene"]==half])
        data["shapeTrace"]=source(key)=="skill"
        with tempfile.TemporaryFile(dir=CACHE) as f:
            f.write(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode())
            count=len(data["frames"])
            del data
            f.seek(0)
            raw=json.loads(subprocess.check_output(["node",str(HERE/"shape_runner.mjs"),str(SOCCER/"web")],
                                                    stdin=f,timeout=360))
            if source(key)=="skill" and len(raw["state"])!=count:
                raise ValueError("shape data incomplete")
            for name,items in raw.items():
                report[name].extend(items)
            print(key,"observed"if visible else "all",half,{k:len(v)for k,v in raw.items()},round(time.monotonic()-start,1),flush=True)
    save(dest,dict(key=key,visible=visible,version=version,**report))


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("keys",nargs="*")
    args=ap.parse_args()
    rev=versions()
    for name in args.keys or games():
        for vis in ([True,False]if source(name)=="skill"else [False]):
            run(name,vis,rev)

