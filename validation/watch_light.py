"""Audit the optional ball finder at native image times, not only at detector samples."""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import subprocess

from common import CACHE, HERE, SOCCER, STUDIO, file_hash, load
import gs_source


def count(labels, rings):
    total = Counter(native=len(labels))
    known = [[v["box"] for v in q["objects"] if v["role"]=="ball"] for q in labels]
    total["labelled"] = sum(len(v)==1 for v in known)
    lengths, previous, length = [], -2, 0
    for tick, source, x, y in rings:
        if not (previous < tick < len(labels) and 0 <= source <= tick and
                0 <= x < gs_source.W and 0 <= y < gs_source.H):
            raise ValueError("invalid annotation time or coordinates")
        if tick != previous+1:
            if length:
                lengths.append(length)
            length = 0
        previous = tick
        length += 1
        total["shown"] += 1
        total["held"] += source < tick
        if len(known[tick]) != 1:
            total["unscored"] += 1
            continue
        u,v,w,h = [n/1.5 for n in known[tick][0]]
        d = math.hypot(x-u-w/2, y-v-h/2)
        total["withLabel"] += 1
        total["near"] += d <= 18
        total["far"] += d > 36
        total["inside"] += u<=x<=u+w and v<=y<=v+h
        total["heldNear"] += source<tick and d<=18
    if length:
        lengths.append(length)
    total["sequences"] = len(lengths)
    total["under200"] = sum(n<5 for n in lengths)
    total["over400ticks"] = sum(n for n in lengths if n>=10)
    return total


def signature():
    files = [Path(__file__),HERE/"watch_light.mjs",STUDIO/"web/watch.mjs",
             *sorted((SOCCER/"web").glob("*.mjs"))]
    return hashlib.sha256("".join(map(file_hash,files)).encode()).hexdigest()


def run(folder, result, selected):
    stamp = signature()
    seen, totals, clips = set(), defaultdict(Counter), []
    for mode in ["standard", "detail"]:
        head = folder/mode
        generated = subprocess.check_output(["node",str(HERE/"watch_light.mjs"),str(head),*selected],timeout=600)
        for line in generated.splitlines():
            data = json.loads(line)
            name = data["name"]
            path = head/name
            label = load(CACHE/"gamestate-labels"/name)
            source = load(path)
            split = label["split"]
            if ((mode,name) in seen or label["clip"]!=path.stem or split!=source["version"]["split"] or
                    label["source"]!=gs_source.ids(split)["digest"] or
                    any(h!=label["frames"][i] for i,h,_,_ in source["rows"])):
                raise ValueError("unpaired video frames")
            seen.add((mode,name))
            values = {arm:count(label["rows"],data[arm]) for arm in ["raw","shown"]}
            for arm,stats in values.items():
                for key in [mode,mode+"-"+split]:
                    totals[key+"-"+arm].update(stats)
                    totals[key+"-"+arm]["clips"]+=1
            clips.append(dict(mode=mode, name=name, split=split, hash=file_hash(path), values=values))
    names = {Path(name).stem for _,name in seen}
    if (signature()!=stamp or not seen or len(names)*2!=len(seen) or
            selected and set(selected)!=names):
        raise ValueError("missing clips or changed code")
    with result.open("x") as output:
        json.dump(dict(engine=stamp,results=totals,clips=clips),output,allow_nan=False,indent=2)
    for mode in ("standard","detail"):
        print(mode,dict(totals[mode+"-shown"]))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--only",nargs="*",default=[])
    args = parser.parse_args()
    run(args.folder, args.output, args.only)
