"""Run the unchanged tactics desk at every supplied frame, without phase labels."""
from __future__ import annotations

import argparse
from itertools import groupby
import json
import subprocess
import tempfile
import time

from common import CACHE, HERE, SOCCER, file_hash, guard, load, save
from feeds import BASE, games, source
import pass_grid as g
import pass_motion as m
import playback
import style_clock

TAG = "tactical-conditions"
ARMS = ("native", "first", "wide", "long", "complete", "completeLong")
REAL = ("native", "first", "complete")


def version():
    return guard(TAG, [HERE / f for f in ("counter_board.py", "counter_board.mjs", "COUNTER_BOARD.md",
                 "style_clock.py", "style_clock.mjs", "pass_grid.py", "pass_motion.py", "playback.py", "feeds.py")]
                 + [SOCCER / "tools/coordinate_match.py", *sorted((SOCCER / "src/football").glob("*.py")),
                    *sorted((SOCCER / "web").glob("*.mjs"))])


def trial(arm):
    if arm not in ARMS:
        raise ValueError(arm)
    return arm not in ("complete", "completeLong"), 5 if arm=="first" else 10


def keys():
    return [k for k in games() if source(k)=="skill"]


def target(key,arm):
    return CACHE/TAG/arm/(key+".json")


def signature(key,arm,rev):
    seen,hz=trial(arm)
    files=[BASE/f"{key}.json", BASE/f"{key}.npz", playback.path(key,hz,seen)]
    if arm in ("native", "complete"):
        files.append(CACHE/style_clock.TAG/f"{key}-{'seen' if seen else 'all'}.json")
    if arm not in REAL:
        files.extend([g.destination(key,seen),m.target(key,seen)])
    return dict(key=key,arm=arm,code=rev,hashes=[file_hash(p) for p in files])


def prepare(key,arm,meta,original,base,motion):
    seen,hz=trial(arm)
    frames=list(playback.observations(meta,hz,seen))
    if arm in REAL:
        q=load(playback.path(key,hz,seen))
        if (q["rate"],q["version"]["impl"],q["visible"],q["counts"]["frames"],q["key"])!=(hz,original,seen,len(frames),key):
            raise ValueError("different original log")
        events=q["events"]
    else:
        mode="wide" if arm=="wide" else "long"
        reader=m.Motion(mode)
        for f in frames:
            f["owner"]=playback.identified(f["p"],f["b"][4:] or None,g.R5,.25)
            reader.push(f)
        status=reader.finish()
        prev=m.read(key,seen,motion)
        if prev["input"]!=file_hash(g.destination(key,seen)) or status!=prev["runs"][mode]:
            raise ValueError("pass experiment diverged")
        former=g.read(key,seen,base)["methods"]["wide"]
        if mode=="wide" and (reader.contacts!=former["contacts"] or status["passes"]!=former["passes"]):
            raise ValueError("radius experiment diverged")
        events=[dict(e,id=f"v{i}") for i,e in enumerate(reader.events)]
    if any(not e["from"]<e["t"]<e["known"] or e["known"]-e["t"]>.31+g.FLOAT for e in events):
        raise ValueError("unverifiable event time")
    return frames,events


def assert_original(key,arm,menu,rows,original):
    seen,_=trial(arm)
    trace=load(CACHE/style_clock.TAG/f"{key}-{'seen' if seen else 'all'}.json")
    earlier=[[scene,tick//10,h[:4],a[:4]] for scene,tick,h,a in rows if tick%10==0]
    if earlier!=trace["frames"] or menu!=trace["menu"] or trace["version"]["engine"]!=original:
        raise ValueError("mismatch with previous 1-second trace")
    return len(earlier)*2


def replay(key,arm,revisions):
    rev,original,base,motion=revisions
    seen,hz=trial(arm)
    meta=load(BASE/f"{key}.json")
    frames,events=prepare(key,arm,meta,original,base,motion)
    menu=None
    rows=[]
    checks=[]
    for half,group in groupby(frames,lambda r:r["scene"]):
        part=list(group)
        local=[e for e in events if e["scene"]==half]
        payload=playback.record(meta,hz,part,local)
        with tempfile.TemporaryFile(dir=CACHE) as stream:
            stream.write(json.dumps(payload,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode())
            stream.seek(0)
            data=json.loads(subprocess.check_output(
                ["node", str(HERE/"counter_board.mjs"), str(SOCCER/"web")],stdin=stream,timeout=1200))
        if menu and menu!=data["menu"] or len(data["menu"])!=18:
            raise ValueError("incompatible style menu")
        menu=data["menu"]
        if any(r[0]!=f["scene"] or r[1]!=round(f["t"]*10) or r[2][1]!=r[3][1]
               for r,f in zip(data["rows"],part,strict=True)):
            raise ValueError("not time aligned")
        rows.extend(data["rows"])
        checks.extend(data["checks"])
    if len(frames)!=len(rows)or checks!=[r[1] for r in rows if r[1]%600 in (170,474)]:
        raise ValueError("incomplete samples")
    verified=assert_original(key,arm,menu,rows,original) if hz==10 and arm in REAL else 0
    return dict(version=signature(key,arm,rev),menu=menu,checks=checks,verified=verified,
                rows=rows,events=events,owners=sum(f["owner"] is not None for f in frames))


def read(key,arm,rev):
    q=load(target(key,arm))
    if q["version"]!=signature(key,arm,rev):
        raise ValueError("different tactical trace")
    return q


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--arm",choices=ARMS,action="append")
    parser.add_argument("keys",nargs="*")
    args=parser.parse_args()
    selected=args.keys or keys()
    if set(selected)-set(keys()):
        raise ValueError("unknown game")
    start=time.monotonic()
    revisions=version(),playback.versions(),g.version(),m.version()
    for arm in args.arm or ARMS:
        for k in selected:
            if not target(k,arm).exists():
                save(target(k,arm),replay(k,arm,revisions))
            data=read(k,arm,revisions[0])
            print(arm,k,len(data["rows"]),len(data["events"]),2*len(data["checks"]),data["verified"],
                  round(time.monotonic()-start,1),flush=True)
            del data
    if revisions!=(version(),playback.versions(),g.version(),m.version()):
        raise ValueError("engine changed during experiment")


if __name__=="__main__":
    main()

