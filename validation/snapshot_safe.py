"""Complete-case StatsBomb 360 replication with upstream damage disclosed.

The release is pinned. Never splice other versions, zero-fill player locations,
invent a missing pass or drop a game just because a football heuristic failed.
"""
from __future__ import annotations

from pathlib import Path
import json
from common import HERE,OUT,SOCCER,guard,load,save
import snapshots
from snapshot_audit import inspect


def main():
    audit=OUT/"snapshot-integrity.json"
    if not audit.is_file():
        inspect()
    bad=load(audit)["damaged"]
    omit={r["key"]:dict(reason="invalid JSON (zero bytes)",count=r["zeros"]) for r in bad}
    revision=guard(snapshots.TAG,[Path(snapshots.__file__),HERE/"snapshot.mjs",*(SOCCER/"web").glob("*.mjs")])
    groups=snapshots.inventory()
    if not set(omit).issubset(groups):
        raise ValueError("unexpected exclusion")
    good=[]
    with snapshots.engine()as compute:
        for i,(key,group)in enumerate(groups.items(),1):
            if key in omit:
                continue
            dest=OUT/snapshots.TAG/f"{key}.json"
            if dest.is_file():
                item=load(dest)
                if item["revision"]!=revision or item["group"]!=group:
                    raise ValueError("stale snapshot result")
            else:
                try:
                    events=load(snapshots.BASE/"events"/(key+".json"))
                    frames=load(snapshots.BASE/"three-sixty"/(key+".json"))
                except json.JSONDecodeError as err:
                    omit[key]=dict(reason="invalid JSON",line=err.lineno)
                    print("omit",key,err.lineno,flush=True)
                    continue
                result=snapshots.evaluate(key,events,frames,compute)
                rows=result["rows"]
                save(dest,dict(revision=revision,group=group,summary=result["summary"],
                        all=snapshots.reduction(rows),
                        regular=snapshots.reduction([r for r in rows if r["regular"]]),
                        completeCircle=snapshots.reduction([r for r in rows if r["inside"]])))
            good.append(key)
            if i%25==0:
                print("checked",i,len(good),flush=True)
    if not set(good).isdisjoint(omit)or set(good)|set(omit)!=set(groups):
        raise ValueError("source accounting")
    save(OUT/"snapshot-completion.json",dict(checked=len(groups),included=good,excluded=omit,revision=revision))
    print("complete",len(good),len(omit),omit,flush=True)


if __name__=="__main__":
    main()
