"""Run a separate instrumented history. No provider actions or player roles are inputs."""
from __future__ import annotations
import argparse
import contextlib
import gzip
import json
import subprocess
import numpy as np

from acb import run_game,PRED
from acb_source import TRACK,DIRECTIONS,fixtures
from common import HERE,STUDIO,CACHE,load,guard,file_hash

OBS=CACHE/"acb-traces"


@contextlib.contextmanager
def watcher():
    with subprocess.Popen(["node",str(HERE/"acb_watch.mjs")],stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE,text=True,encoding="utf-8")as node:
        def issue(payload):
            node.stdin.write(json.dumps(payload,separators=(",",":"),allow_nan=False)+"\n")
            node.stdin.flush()
            line=node.stdout.readline()
            if not line:
                raise RuntimeError("court audit runner stopped")
            res=json.loads(line)
            assert res["name"]==payload["name"]
            return res
        try:
            yield issue
        finally:
            node.stdin.close()
            if node.wait(timeout=20):
                raise RuntimeError("court audit runner failed")


def observe(execute,k):
    cell="full25"
    source=TRACK/f"{k}.npz"
    with np.load(source)as study:
        arrays=study["t"],study["p"],study["b"]
    sides=load(DIRECTIONS/f"{k}.json")
    out=dict(calls=[],tries=[])
    def traced(req):
        result=execute(req)
        for key in ("calls","tries"):
            out[key].extend(result.pop(key))
        return result
    report,control,contact=run_game(traced,f"{k}:{cell}",arrays,sides,cell)
    # Only compare with recorded baseline once the blinded run finishes.
    before=PRED/cell/f"{k}.json"
    a=load(before)
    assert a["source"]==file_hash(source)
    for key,v in report.items():
        assert v==a[key],(k,key)
    assert file_hash(before.with_suffix(".npz"))==a["controlHash"]
    with np.load(before.with_suffix(".npz"))as z:
        assert np.array_equal(z["control"],control)and np.array_equal(z["contact"],contact)
    valid=arrays[0][control>0,0].astype(int)
    assert len(out["calls"])==len(valid)
    assert [(c[0],c[1])for c in out["calls"]]==list(zip(valid,control[control>0],strict=True))
    def check(kind,label):
        q1=[(int(round(e["t"]*25)),e["id"],e["to"],int(round(e["known"]*25)))
            for e in a["events"]if e["kind"]==kind]
        q2=[(r["t"],r["id"],r["to"],r[label])for r in out["tries"]if label in r]
        assert q1==q2
    check("screen","fired")
    check("switch","changed")
    return dict(**out,digest=file_hash(before),game=k,control=a["controlHash"],eventCount=len(a["events"]))


def read(k):
    with gzip.open(OBS/f"{k}.json.gz","rb")as f:
        return json.load(f)


def main(limit):
    OBS.mkdir(parents=True,exist_ok=True)
    files=[*(STUDIO/"web").glob("court-*.mjs"),STUDIO/"web/court-geometry.json"]
    ver=guard("acb-trace",[HERE/z for z in ("acb_trace.py","acb_watch.mjs","acb.py","SCREEN_TRACE.md")]+files)
    with watcher()as flow:
        for k in list(fixtures())[:limit]:
            path=OBS/f"{k}.json.gz"
            if path.exists():
                old=read(k)
                assert old["version"]==ver and old["digest"]==file_hash(PRED/"full25"/f"{k}.json")
                continue
            print("start",k,flush=True)
            out=observe(flow,k)
            out["version"]=ver
            tmp=path.with_suffix(".part.gz")
            with gzip.GzipFile(filename=str(tmp),mode="wb",mtime=0,compresslevel=5)as f:
                f.write(json.dumps(out,separators=(",",":"),allow_nan=False).encode())
            tmp.replace(path)
            print("same",k,len(out["calls"]),len(out["tries"]),out["eventCount"],flush=True)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--limit",type=int)
    main(ap.parse_args().limit)
