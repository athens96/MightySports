"""Diagnostic radius sweep. Never use the event labels to change the plan."""
from __future__ import annotations

from pathlib import Path
import json
import subprocess
import time

from common import HERE, CACHE, SOCCER, guard, load, save
import layout

TAG = "layout-limits"
LIMITS = tuple(range(1,9))


def revision():
    return guard(TAG, [Path(__file__),HERE/"layout_limits.mjs",HERE/"layout.py",*(SOCCER/"web").glob("*.mjs")])


def run():
    t0 = time.monotonic()
    model, original = revision(), layout.revision()
    with subprocess.Popen(["node", str(HERE/"layout_limits.mjs"), str(SOCCER/"web")],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,encoding="utf-8",text=True) as child:
        def run_layout(key, batch):
            child.stdin.write(json.dumps(dict(key=key,batch=batch),allow_nan=False,separators=(",",":"))+"\n")
            child.stdin.flush()
            output = json.loads(child.stdout.readline())
            if (output["key"],len(output["results"]),output["limit"]) != (key,len(batch),8):
                raise ValueError("decision worker")
            return output

        for i,key in enumerate(layout.games("skill"),1):
            path = CACHE/TAG/(key+".json")
            ref = load(CACHE/layout.TAG/"skill"/(key+".json"))
            if ref["revision"] != original or ref["key"]!=key:
                raise ValueError("source mismatch")
            header = dict(revision=model,original=original,key=key,digests=ref["digests"])
            if path.is_file():
                existing = load(path)
                if any(existing[k]!=v for k,v in header.items()):
                    raise ValueError("stale layout cache")
                continue
            result = layout.skill(key,run_layout)
            if result["choices"]!=ref["choices"] or result["counts"]!=ref["counts"]:
                raise ValueError("candidate or data change")
            for r,q in zip(result["rows"],ref["rows"],strict=True):
                if any(q[k]!=v for k,v in r.items() if k not in layout.ARMS):
                    raise ValueError("different reference")
                for mode in layout.ARMS:
                    if r[mode].keys() != q[mode].keys():
                        raise ValueError("unpaired clocks")
                    for shift,limits in r[mode].items():
                        before = q[mode][shift]
                        if (limits is not None) != ("top" in before):
                            raise ValueError("unmatched evaluation gate")
                        if limits is None:
                            continue
                        if (list(limits)!=result["choices"] or
                                any(v is not None and v not in LIMITS for v in limits.values()) or
                                {k for k,v in limits.items() if v is not None} != set(before["met"])):
                            raise ValueError("default not reproduced")
            save(path, dict(**header,**result))
            print(i,key,len(result["rows"]),round(time.monotonic()-t0,1),flush=True)
        child.stdin.close()
        if child.wait(timeout=40):
            raise RuntimeError("plan comparison failed")


if __name__ == "__main__":
    run()

