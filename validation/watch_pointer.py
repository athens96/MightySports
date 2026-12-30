"""Player label continuity when every visible player gets a 3.6 s solo trial.

Run on real video detections without passing the matching reference to JS.
Visible windows start at .5 s, repeated every 3.6 s. Eligibility requires
an actual scene and positions, but not that a commentary is warranted.
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import math
import hashlib
import json
from pathlib import Path
import subprocess

from common import CACHE, HERE, SOCCER, STUDIO, file_hash, load
import gs_match


def compare_boot(totals, film, tracks, start, track, ticks, boots):
    # Reference boxes are 1920x1080. This measures distance to the centre
    # of their lower edge, not an annotated toe or a pitch coordinate.
    origin = tracks[start].get(track)
    last = start
    for i,x,y,rx,ry in boots:
        if (i not in ticks or i <= last or not (0 <= x < 1280 and 0 <= y < 720
                and 0 < rx < 1280 and 0 < ry < 720)):
            raise ValueError("invalid ground marker")
        last = i
        totals["boots"] += 1
        if origin is None:
            continue
        now = tracks[i].get(track)
        totals["boot_changed"] += now is not None and now != origin
        actor = next((p for p in film[i].athletes if p["id"] == origin), None)
        if actor is None:
            continue
        totals["boot_visible"] += 1
        if now != origin:
            continue
        totals["boot_stable"] += 1
        left,top,w,h = actor["box"]
        dx,dy = x - (left + w/2)*2/3, y - (top + h)*2/3
        dist = math.hypot(dx,dy)
        totals["boot_near"] += dist <= h*2/3*.15
        totals["boot_ten_px"] += dist <= 10
        totals["boot_inside"] += math.hypot(dx/rx,dy/ry) <= 1


def compare(trials, film):
    times = [row.observed["t"] for row in film]
    scenes = [row.observed["scene"] for row in film]
    tracks = [{p[0]: ref for ref, p in row.pairs.items()} for row in film]
    visible = [{p["id"] for p in row.athletes} for row in film]
    totals = Counter()
    seen = set()
    for trial in trials:
        start, track, ticks = trial[:3]
        if len(trial) not in (3,4):
            raise ValueError("invalid player trial")
        if start < 0 or start >= len(film) or ticks != sorted(set(ticks)) or (start, track) in seen:
            raise ValueError("invalid player trial")
        seen.add((start,track))
        totals["offered"] += 1
        totals["shown"] += len(ticks)
        totals["started"] += bool(ticks)
        origin = tracks[start].get(track)
        opportunities = set()
        changed = False
        for i in range(start+1,len(film)):
            dt = times[i]-times[start]
            if dt >= 3.6-.00001 or scenes[i] != scenes[start]:
                break
            if dt < .14:
                continue
            opportunities.add(i)
            if origin in visible[i]:
                totals["opportunities"] += 1
        if not set(ticks).issubset(opportunities):
            raise ValueError("label outside original shot")
        if len(trial) == 4:
            compare_boot(totals, film, tracks, start, track, ticks, trial[3])
        if origin is None:
            continue
        totals["origin"] += 1
        for i in ticks:
            now = tracks[i].get(track)
            if now is None:
                continue
            totals["matched"] += 1
            totals["stable"] += now == origin
            changed |= now != origin
            totals["changed"] += now != origin
            totals["within_1s"] += now != origin and times[i] - times[start] < 1
        totals["ever_changed"] += changed
    return totals


def engine():
    files=[Path(__file__), HERE/"watch_pointer.mjs", HERE/"gs_match.py",
        STUDIO/"web/watch.mjs", STUDIO/"web/watch-map.mjs", *sorted((SOCCER/"web").glob("*.mjs"))]
    return hashlib.sha256("".join(map(file_hash,files)).encode()).hexdigest()


def evaluate(vision, output, subset):
    code=engine()
    seen=set()
    results=defaultdict(Counter)
    clips=[]
    for arm in ("detail","standard"):
        folder=vision/arm
        # JS receives camera detections only. All trials finish before opening labels.
        computed=subprocess.check_output(["node",str(HERE/"watch_pointer.mjs"),str(folder),*subset],timeout=300)
        for line in computed.splitlines():
            rec=json.loads(line)
            name=rec["name"]
            if (arm,name) in seen:
                raise ValueError("duplicate")
            seen.add((arm,name))
            path=folder/name
            raw=load(path)
            label=load(CACHE/"gamestate-labels"/name)
            if rec["version"]!=raw["version"] or raw["version"]["source"]!=label["source"]:
                raise ValueError("different camera source")
            aligned=gs_match.align(label,raw)
            values=compare(rec["trials"],aligned)
            clips.append(dict(name=name,arm=arm,split=label["split"],digest=file_hash(path),values=values))
            for key in (arm,arm+"-"+label["split"]):
                results[key].update(values)
                results[key]["clips"]+=1
        print(arm,dict(results[arm]),flush=True)
    names={name for _,name in seen}
    if code!=engine() or not names or len(seen)!=2*len(names) or (subset and names!={s+".json" for s in subset}):
        raise ValueError("incomplete source set")
    with output.open("x",encoding="utf8") as fp:
        json.dump(dict(engine=code,results=results,clips=clips),fp,allow_nan=False)


if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("vision",type=Path)
    ap.add_argument("output",type=Path)
    ap.add_argument("--only",nargs="+",default=[])
    args=ap.parse_args()
    evaluate(args.vision,args.output,args.only)
