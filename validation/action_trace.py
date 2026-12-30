"""Expose only the identities behind existing tactical evidence in a temporary local module."""
from __future__ import annotations

import argparse
from itertools import groupby
import json
from pathlib import Path
import subprocess
import tempfile
import time

from common import CACHE,SOCCER,HERE,load,save,file_hash,guard
from feeds import BASE,games,source
from playback import observations,record,path,versions
from desk_batch import group
from phase_overlap import trace

TAG="action-trace"
RUNNER=HERE/"action_trace.mjs"
WEB=SOCCER/"web"


def copies(folder):
    # Resolve dependencies against the same modules as the unmodified production import.
    original=(WEB/"tactics.mjs").read_text()
    assert original.count("from './")==2
    for dep in ("match","ball"):
        clause=f"from './{dep}.mjs'"
        assert original.count(clause)==1
        original=original.replace(clause,"from "+json.dumps((WEB/(dep+".mjs")).as_uri()))
    assert original.count("function observedPlay(")==1 and original.count("function styleChecks(")==1
    target=Path(folder)/"read_only.mjs"
    target.write_text(original+"\nexport { observedPlay, styleChecks }\n")
    return target


def signature():
    return guard(TAG,[HERE/"action_trace.py",RUNNER,HERE/"ACTIONS.md",HERE/"playback.py",
                      HERE/"feeds.py",HERE/"desk_batch.py",*(WEB.glob("*.mjs"))])


def where(key,hz,visible):
    return CACHE/TAG/group(key,hz,visible)/f"{key}.json"


def evaluate(key,hz,visible,revision,adapter,frozen):
    logpath=path(key,hz,visible)
    frozen_log=load(logpath)
    assert frozen_log["version"]["impl"]==revision
    meta=load(BASE/f"{key}.json")
    identity=dict(engine=revision,diagnostic=frozen,events=file_hash(logpath),data=file_hash(BASE/f"{key}.npz"))
    target=where(key,hz,visible)
    if target.exists():
        assert load(target)["version"]==identity
        return
    output=[];grid=[];sparse=[]
    events=frozen_log["events"]
    index={q["id"]:q for q in events}
    assert len(index)==len(events)
    for half,frames in groupby(observations(meta,hz,visible),key=lambda f:f["scene"]):
        doc=record(meta,hz,list(frames),[q for q in events if q["scene"]==half])
        with tempfile.TemporaryFile(dir=CACHE)as temp:
            temp.write(json.dumps(doc,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode())
            expected=[q["t"]for q in doc["frames"]if q["t"].is_integer()]
            del doc
            temp.seek(0)
            raw=subprocess.check_output(["node",str(RUNNER),str(WEB),str(adapter)],stdin=temp,timeout=600)
        data=json.loads(raw)
        assert [q[1]for q in data["check"]]==expected
        assert [v for v in expected if v%60==17]==data["sparse"]
        assert len(data["menu"])==18
        for r in data["actors"]:
            ids=r["ids"]
            assert r["scene"]==half and len(ids)==len(set(ids))
            if r["cross"]:
                assert r["cross"]in ids
            for k in [*ids,*([r["regain"]]if r["regain"]else[])]:
                e=index[k]
                assert (e["side"],e["scene"])==(r["side"],half)and e["known"]<=r["t"]
                assert (e["type"]=="pass")==bool(k in ids)
        output.extend(data["actors"])
        grid.extend(data["check"])
        sparse.extend(data["sparse"])
    if hz==10:
        baseline=trace(key,"seen"if visible else"all")
        assert baseline["frames"]==grid and baseline["menu"]==data["menu"]
    save(target,dict(key=key,hz=hz,seen=visible,actors=output,frames=grid,sparse=sparse,version=identity))
    print("complete",key,hz,visible,len(grid),len(output),len(sparse),flush=True)


def run():
    p=argparse.ArgumentParser()
    p.add_argument("--keys",nargs="+")
    args=p.parse_args()
    choices=[k for k in games()if source(k)=="skill"]
    revision,frozen=versions(),signature()
    start=time.monotonic()
    with tempfile.TemporaryDirectory(dir=CACHE)as tmp:
        module=copies(tmp)
        for key in args.keys or choices:
            assert key in choices
            for hz in (10,5):
                for seen in (True,False):
                    evaluate(key,hz,seen,revision,module,frozen)
            print("game",key,round(time.monotonic()-start,1),flush=True)
    if versions()!=revision or signature()!=frozen:
        raise ValueError("implementation changed")


if __name__=="__main__":
    run()
