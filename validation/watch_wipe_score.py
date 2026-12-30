"""Measure on-screen commentary with and without inferred replay intervals."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import subprocess

from common import CACHE, HERE, SOCCER, STUDIO, file_hash, load, save
import tac_clock
import tac_run
import tac_source


def ticks(indexes, bound):
    result = set(indexes)
    if len(result)!=len(indexes) or any(type(i) is not int or i<0 or i>=bound for i in indexes):
        raise ValueError("invalid or duplicate sample")
    return result


def compare_clip(result, labels):
    n, rate = labels["n"], result["fps"]
    ids = tac_clock.source_ids(n,rate)
    if len(ids)!=result["frames"]:
        raise ValueError("missing samples")
    left = set(range(len(ids)))
    blocked = ticks(result["blocked"],len(ids))
    totals = defaultdict(Counter)

    def append(kind,mask):
        tallies=totals[kind]
        tallies["frames"]+=len(mask)
        tallies["blocked"]+=len(mask & blocked)
        if kind!="unlabelled":
            tallies["ranges"]+=1
            tallies["measured"]+=bool(mask)
            tallies["held"]+=bool(mask & blocked)
        for key in ("desk","visible","speech"):
            before=ticks(result["before"][key],len(ids)) & mask
            after=ticks(result["after"][key],len(ids)) & mask
            tallies[key]+=len(after)
            tallies["before_"+key]+=len(before)
            tallies["lost_"+key]+=len(before-after)
            tallies["new_"+key]+=len(after-before)
            if kind!="unlabelled":
                tallies["ranges_"+key]+=bool(after)
                tallies["prior_ranges_"+key]+=bool(before)

    prior=0
    for event in labels["events"]:
        lo,hi=event["start"],event["end"]
        if event["kind"] not in ("live","replay") or not prior<lo<=hi<=n+1:
            raise ValueError("invalid or overlapping labels")
        prior=hi
        # TACDEC intervals include endpoints and number source frames from 1.
        mask={i for i,v in enumerate(ids) if lo<=v+1<=hi}
        append(event["kind"],mask)
        left-=mask
    append("unlabelled",left)
    return totals


def engine():
    files = [HERE/name for name in ("watch_wipe.mjs","watch_wipe_score.py","watch_wipe_input.py")]
    files += sorted((SOCCER/"web").glob("*.mjs"))+sorted((STUDIO/"web").glob("watch*.mjs"))
    return sha256("".join(file_hash(p) for p in files).encode()).hexdigest()


def evaluate(year, directory):
    from football import broadcast_wipe
    detector = file_hash(Path(broadcast_wipe.__file__))
    revision = engine()
    manifest = load(tac_source.INDEX)
    rows = {r["key"]:r for r in manifest["clips"] if r["year"]==year}
    size = {2021:92,2022:333}[year]
    if len(rows)!=size or manifest["digest"]!=tac_source.PIN[tac_source.VIDEOS]:
        raise ValueError("wrong source list")
    # The archived people, pitch and ball observations are held fixed. The
    # older vision revision must match across clips and both frame rates.
    source = CACHE/tac_run.TAG
    seasons = set()
    for key, clip in rows.items():
        signal = load(directory/(key+".json"))
        if signal["clip"]!=clip or signal["detector"]!=detector:
            raise ValueError("transition inputs differ")
        for mode, rate in tac_run.MODES.items():
            sample_count = tac_clock.observed(clip["n"],rate)
            ticks(signal["signals"][str(rate)],sample_count)
            original = load(tac_run.path(clip,mode))
            tac_run.check(original,clip,mode,original["revision"])
            seasons.add(original["revision"])
    if len(seasons)!=1:
        raise ValueError("mixed upstream vision revisions")
    upstream = seasons.pop()
    watcher = HERE/"watch_wipe.mjs"
    messages = subprocess.check_output(["node",watcher,source,directory,str(year)],text=True)
    if revision!=engine():
        raise ValueError("watch code changed")
    labels=tac_source.labels()
    inputs=set()
    aggregate = {mode:defaultdict(Counter) for mode in tac_run.MODES}
    for line in messages.splitlines():
        value=json.loads(line)
        mode,key=value["mode"],value["key"]
        if (mode,key) in inputs or key not in rows or value["detector"]!=detector or value["revision"]!=upstream:
            raise ValueError("unexpected output")
        inputs.add((mode,key))
        truth=labels[key]
        if value["fps"]!=tac_run.MODES[mode] or any(truth[k]!=rows[key][k] for k in ("year","game","n")):
            raise ValueError("wrong input or label clock")
        for kind,counts in compare_clip(value,truth).items():
            aggregate[mode][kind].update(counts)
    if len(inputs)!=2*size:
        raise ValueError("incomplete analysis")
    return dict(year=year,detector=detector,upstream=upstream,engine=revision,
                clips=size,games=len({r["game"] for r in rows.values()}),counts=aggregate)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory",type=Path)
    parser.add_argument("destination",type=Path)
    parser.add_argument("--year",type=int,choices=(2021,2022),required=True)
    args=parser.parse_args()
    answer=evaluate(args.year,args.directory)
    save(args.destination,answer)
    print(answer["year"],answer["clips"],answer["games"])
