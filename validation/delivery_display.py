"""Trace where the fixed, newly proposed switches first stop in the installed board."""
from __future__ import annotations

from collections import Counter
from itertools import groupby
import json
import subprocess
import tempfile
import time

from common import OUT,CACHE,HERE,SOCCER,load,save,guard,file_hash
from delivery_recheck import change,span,gaps,tuning,board,labels,review,require
import delivery_recheck as scores
from delivery_curve import playback,variants,grid

TAG="long-path-display"
FILE=OUT/TAG/"diagnostic.json"
CATEGORIES=("interruption","invalid","distance","hold","ball","stopped","position","support","unknown","context","accepted")


def version():
    return guard(TAG,[HERE/n for n in ("DELIVERY_DISPLAY.md","delivery_display.py","delivery_display.mjs",
      "delivery_recheck.py","delivery_board.mjs","delivery_curve.py","delivery_gaps.py",
      "common.py","camera_inventory.py")]+[SOCCER/"web/tactics.mjs"])


def signature():
    return dict(code=version(),analysis=scores.signature(),results=file_hash(scores.FILE))


def trace(meta,frames,events):
    outcomes=[]
    for scene,block in groupby(frames,lambda q:q["scene"]):
        actions=[e for e in events if e["scene"]==scene]
        if not any(e["id"].startswith("new-")for e in actions):continue
        record=playback.record(meta,10,list(block),actions)
        with tempfile.TemporaryFile(dir=CACHE)as stream:
            stream.write(json.dumps(record,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode())
            stream.seek(0)
            data=json.loads(subprocess.check_output(["node",str(HERE/"delivery_display.mjs"),str(SOCCER/"web")],
                             stdin=stream,timeout=240))
        outcomes.extend(data)
    return outcomes


def confirm(entry,answer,flags):
    info=answer["seen"]
    require(all(entry["check"][k]==info[k]for k in ("top","direction","ready","best","eligible"))and
           entry["check"]["scores"]==info["conditions"]and entry["single"]==info["alone"]and
           entry["separate"]==info["separate"]and entry["far"]==flags["distant"],"same installed judgement")
    require(entry["covered"]==bool(answer["route"]and answer["route"]["covered"])and
           (entry["result"]=="accepted")==("switch"in info["eligible"]and "switch"in info["alone"]),
           "same route verdict")


def observed(data):
    counts=Counter(q["result"]for q in data)
    require(sum(counts[k]for k in CATEGORIES)==len(data),"all switch outcomes")
    return dict(n=len(data),far=sum(q["far"]for q in data),overlap=sum(q["far"]and q["interruption"]for q in data),
       **{k:counts[k]for k in CATEGORIES})


def play(key,seen,method,meta,rows,groups,previous,v,cached):
    doc=change.read(key,seen,method,v)
    active={q["event"]["id"]:q["tag"]for q in doc["extra"]if q["tag"]["cross"]}
    earlier=previous["summary"]
    require(len(active)==earlier["proposed"],"fixed extra set")
    out=[]
    if active:
        if method=="native":events=load(playback.path(key,10,seen))["events"]
        else:events=variants.read(key,seen,method,v["trace"]["engine"])[0]
        all_events=change.alternate(events,doc["extra"],"cross")
        actions=[e for e in all_events if e["type"]=="pass"]
        if not cached:cached.extend(playback.observations(meta,10,seen))
        if method=="long":
            for f in cached:f["owner"]=playback.identified(f["p"],f["b"][4:]or None,grid.R5,.25)
        output=trace(meta,cached,all_events)
        require(len(output)==len(active)==len({r["id"]for r in output}),"all new candidates")
        mapping=review.correspond(actions,rows,"600")
        positions={e["id"]:i for i,e in enumerate(actions)}
        answers={q["id"]:q for q in doc["replay"]["answers"]}
        for q in output:
            confirm(q,answers[q["id"]],active[q["id"]])
            out.append(dict(q,ref=mapping.get(positions[q["id"]])))
    linked=next(x for x in previous["trials"]if x["choice"]=="cross"and x["gate"]=="600")
    all_rows=[dict(group="extra",**observed(out)),dict(group="linked",**observed([q for q in out if q["ref"]is not None]))]
    t=all_rows[0]
    require(all_rows[1]["n"]==linked["matchedExtra"]and t["far"]==earlier["distant"]and
          t["n"]-t["interruption"]-t["invalid"]-t["distance"]==earlier["cards"],"same links and cards")
    for (basis,kind),indices in groups.items():
        if kind!="switch":continue
        row=observed([q for q in out if q["ref"]in indices])
        count=next(q["newTP"]for q in previous["played"]if (q["basis"],q["kind"])==(basis,kind))
        require((row["n"],row["accepted"])==(linked[basis+"New"],count),"same switch evidence")
        all_rows.append(dict(group=basis,**row))
    return [dict(key=key,sport=board.population(key),seen=seen,method=method,**z)for z in all_rows]


def read():
    doc=load(FILE)
    data=doc["data"]
    require(doc["signature"]==signature()and len(data)==436,"all display checks")
    return data


def main():
    start=time.monotonic()
    if not FILE.exists():
        sig=signature()
        v=sig["analysis"]["curves"]
        earlier=scores.read()
        results=[]
        for key in board.roster():
            rows=labels.read(key,labels.version())["rows"]
            groups=gaps.groupings(rows,key)
            meta=load(board.BASE/(key+".json"))
            for seen in variants.scopes(key):
                cached=[]
                for method in span.MODES:
                    prev=next(q for q in earlier if(q["key"],q["seen"],q["method"])==(key,seen,method))
                    results.extend(play(key,seen,method,meta,rows,groups,prev,v,cached))
                del cached
            print(key,len(results),round(time.monotonic()-start,2),flush=True)
        require(sig==signature(),"same curve study")
        save(FILE,dict(signature=sig,data=results))
    print(len(read()),flush=True)


if __name__=="__main__":main()
