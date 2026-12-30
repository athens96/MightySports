"""Run the live tactics desk without loading provider events or coverage labels."""
from __future__ import annotations
import argparse
import itertools
import json
import subprocess
import tempfile
import time
from pathlib import Path

from common import CACHE, HERE, SOCCER, file_hash, load, save
from feeds import BASE, games, source
from playback import observations, record, versions, contact_radius, identified

CAPTURE=CACHE/"desk-capture"


def group(key,rate,visible):
    return f"{source(key)}-{rate}-"+("observed" if visible else "all")


def observe(meta,rate,visible,cross):
    for f in observations(meta,rate,visible):
        if cross:
            # Controlled comparison only. No reference player is supplied.
            radius=contact_radius(15-rate)
            f["owner"]=identified(f["p"],f["b"][4:]or None,radius,margin=.25)
        yield f


def gather(key,rate,visible,revision,runner,folder,cross=False):
    start=time.monotonic()
    dest=folder/group(key,rate,visible)/(key+".json")
    version=dict(impl=revision,adapter=file_hash(Path(__file__)),runner=file_hash(HERE/runner),
                 playback=file_hash(HERE/"playback.py"),inputs=file_hash(BASE/(key+".json")),
                 xy=file_hash(BASE/(key+".npz")),radius=contact_radius(15-rate if cross else rate))
    if dest.is_file():
        if load(dest)["version"]!=version:
            raise ValueError("stale decision file")
        return
    meta=load(BASE/(key+".json"))
    decisions=[]
    frames=0
    for half,rows in itertools.groupby(observe(meta,rate,visible,cross),lambda f:f["scene"]):
        data=record(meta,rate,list(rows),[])
        frames+=len(data["frames"])
        with tempfile.TemporaryFile(dir=CACHE)as f:
            f.write(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode())
            del data
            f.seek(0)
            items=json.loads(subprocess.check_output(["node",str(HERE/runner),str(SOCCER/"web")],stdin=f,timeout=360))
            if any(q[0]!=half for q in items):
                raise ValueError("period mismatch")
            decisions.extend(items)
    save(dest,dict(version=version,key=key,visible=visible,rate=rate,frames=frames,decisions=decisions))
    print(folder.name,group(key,rate,visible),key,frames,len(decisions),round(time.monotonic()-start,1),flush=True)


def execute(folder,runner,skill_only=False,cross=False):
    ap=argparse.ArgumentParser()
    ap.add_argument("keys",nargs="*")
    ap.add_argument("--rates",nargs="+",type=int,choices=(5,10),default=(10,5))
    args=ap.parse_args()
    rev=versions()
    available=[k for k in games()if not skill_only or source(k)=="skill"]
    for rate in args.rates:
        for key in args.keys or available:
            if key not in available:
                raise ValueError("unexpected game")
            for vis in ([True,False]if source(key)=="skill"else [False]):
                gather(key,rate,vis,rev,runner,folder,cross)

