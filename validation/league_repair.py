"""Supplement a detected delivery only when, after waiting, the original track is still missing."""
from __future__ import annotations

import subprocess
from common import BASEBALL,HERE,OUT,load,save,guard,file_hash
import league_film as film

TAG="league-repair"
LAGS=(400,800)
RESULT=OUT/TAG/"summary.json"


def active(e):
    return e["kind"]=="pitch" and e["used"]


def request(stream,n,lag):
    first=None
    for r in stream:
        t=r[0]
        for e in r[-1]:
            if first is None and active(e):
                first=t
                who=e["id"]
            if first is not None and who==e["id"] and (e["points"] or not active(e)):
                return None
        if first is not None and t-first>=lag:
            return dict(at=t,who=who,signal=first,start=max(0,first-640),end=min((n-1)*40,first+1000))
    return None


def decision(base,dense,gate):
    fallback=dict(supplement=0,wait=None,onset=None)
    if not gate:
        return fallback
    begin=gate["start"]
    original=[e for e in base["events"] if active(e) and e["id"]==gate["who"]]
    if len(original)!=1 or original[0]["points"]:
        return fallback
    matches=[q for q in dense["events"] if active(q) and q["points"]
             and abs(q["ms"]+begin-original[0]["ms"])<=640]
    if len(matches)!=1:
        return fallback
    q=matches[0]
    # Only after the requested dense window is complete and the base event exists.
    available=max(gate["at"],gate["end"],original[0]["confirmed"])
    return dict(supplement=q["points"],wait=available-gate["signal"],onset=available)


def signature():
    return dict(mode=film.source_version(),impl=guard(TAG,[HERE/"BIG_LEAGUE_REPAIR.md",HERE/"league_repair.py"]),
                original={k:file_hash(OUT/film.TAG/(k+".json"))for k in film.CLIPS})


def evaluate():
    ver=signature()
    records=[]
    files=film.paths()
    with subprocess.Popen(["node",HERE/"league_film.mjs",BASEBALL],
                          stdout=subprocess.PIPE,stdin=subprocess.PIPE) as proc:
        try:
            for name in film.CLIPS:
                raw=film.read(name,ver["mode"],files[name])
                frames=film.pixels(files[name])
                memo={}
                for trial in raw["trials"]:
                    if trial["mode"]!="half":
                        continue
                    for lag in LAGS:
                        gate=request(trial["records"],len(frames),lag)
                        replay=None
                        if gate:
                            span=gate["start"],gate["end"]
                            if span not in memo:
                                memo[span]=film.replay(proc,frames[span[0]//40:span[1]//40+1],film.CONFIG[0])
                            replay=memo[span]
                        verdict=decision(trial,replay,gate)
                        records.append(dict(name=name,lag=lag,phase=trial["start"],gate=gate,
                                            replay=replay,**verdict))
                print(name,len(memo))
                del memo,frames
            proc.stdin.write(bytes(16))
        finally:
            proc.stdin.close()
        if proc.wait()!=0 or proc.stdout.read().strip():
            raise ValueError("worker")
    if len(records)!=len(film.CLIPS)*2*len(LAGS):
        raise ValueError("missing phase")
    save(RESULT,dict(source=ver,results=records))
    for w in LAGS:
        items=[r for r in records if r["lag"]==w]
        print(w,sum(r["gate"] is not None for r in items),sum(bool(r["supplement"]) for r in items))


def read():
    data=load(RESULT)
    if signature()!=data["source"]:
        raise ValueError("different source")
    return data["results"]


if __name__=="__main__":
    evaluate()
