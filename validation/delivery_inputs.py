"""Fixed 10 Hz contact alternatives. Recreate the earlier motion logs before reading any references."""
from __future__ import annotations
from itertools import groupby
import time

from common import HERE,CACHE,OUT,guard,file_hash,load,save
from camera_inventory import require
import delivery_board as board
import playback
import pass_grid as grid
import pass_motion as motion

TAG="delivery-replay"
REPORT=OUT/TAG/"all.json"
ARMS=("wide","long")


def version():
    return dict(board=board.version(),app=playback.versions(),grid=grid.version(),motion=motion.version(),
      code=guard(TAG,[HERE/k for k in ("DELIVERY_INPUTS.md","delivery_inputs.py","delivery_board.py","delivery_board.mjs",
                         "pass_grid.py","pass_motion.py","playback.py","common.py","camera_inventory.py")]))


def scopes(key):
    return (True,False) if board.population(key)=="skill"else(False,)


def path(key,seen,arm):
    return CACHE/TAG/(key+("-seen-"if seen else"-all-")+arm+".json")


def signature(key,seen,arm,code):
    return dict(code=code,key=key,seen=seen,arm=arm,grid=file_hash(grid.destination(key,seen)),
        contact=file_hash(motion.target(key,seen)),source=file_hash(board.BASE/(key+".json")),
        coordinates=file_hash(board.BASE/(key+".npz")))


def read(key,seen,arm,code):
    doc=load(path(key,seen,arm))
    require(doc["signature"]==signature(key,seen,arm,code),"10 Hz study identity")
    return doc["events"],board.validate(doc["result"],doc)


def assemble(frames,events,meta):
    checks=0
    results=[]
    counts=0
    names=None
    for scene,block in groupby(frames,lambda f:f["scene"]):
        packet=playback.record(meta,10,list(block),[r for r in events if r["scene"]==scene])
        counts+=len(packet["frames"])
        out=board.judge(packet)
        require(names is None or names==out["names"],"tactics menu")
        require(out["checks"]==(len(out["answers"])+24)//25,"known time checks")
        names=out["names"]
        checks+=out["checks"]
        results.extend(out["answers"])
    require(counts==len(frames),"complete clock")
    result=dict(answers=results,checks=checks,names=names)
    return board.validate(result,dict(events=events))


def generate(key,seen,code):
    if all(path(key,seen,arm).exists()for arm in ARMS):return
    meta=load(board.BASE/(key+".json"))
    original=grid.read(key,seen,code["grid"])["methods"]["wide"]
    accepted=motion.read(key,seen,code["motion"])
    require(accepted["input"]==file_hash(grid.destination(key,seen)),"same widened radius")
    frames=list(playback.observations(meta,10,seen))
    for f in frames:
        f["owner"]=playback.identified(f["p"],f["b"][4:]or None,grid.R5,.25)
    for arm in ARMS:
        dest=path(key,seen,arm)
        if dest.exists():continue
        sig=signature(key,seen,arm,code)
        recorder=motion.Motion(arm)
        for row in frames:recorder.push(row)
        q=recorder.finish()
        require(q==accepted["runs"][arm],"identical contacts, timing and events")
        if arm=="wide":require(q["passes"]==original["passes"]and recorder.contacts==original["contacts"],"same 1.55 m trace")
        events=[dict(r,id=f"v{i}")for i,r in enumerate(recorder.events)]
        require(all(r["from"]<r["t"]<r["known"]<=r["t"]+.31+1e-6 for r in events),"evidence lag")
        result=assemble(frames,events,meta)
        require(sig==signature(key,seen,arm,code),"same inputs at end of half")
        save(dest,dict(signature=sig,result=result,events=events))


def main():
    start=time.monotonic()
    code=version()
    outputs={}
    for key in board.roster():
        for seen in scopes(key):
            generate(key,seen,code)
            for arm in ARMS:
                _,out=read(key,seen,arm,code)
                fn=path(key,seen,arm)
                outputs[fn.name]=dict(digest=file_hash(fn),passes=len(out["answers"]),checks=out["checks"])
            print(len(outputs),key,seen,round(time.monotonic()-start,2),flush=True)
    require(len(outputs)==92 and version()==code,"all alternative trials")
    save(REPORT,dict(signature=code,outputs=outputs))


if __name__=="__main__":main()

