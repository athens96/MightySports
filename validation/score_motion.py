"""Check motion horizons and identify failed contact gates on the exact same timestamps."""
from __future__ import annotations

import argparse
from collections import Counter
import time

from common import HERE,OUT,load,save,file_hash,guard
import pass_grid as grid
import pass_motion as motion
import score_pass_grid as score
from matchers import pair

TAG="speed-score"
GROUPS=("first","held","shared","unlinked")
END_KEYS=("release","arrival")


def version():
    return guard(TAG,[HERE/k for k in ("score_motion.py","pass_motion.py","PASS_MOTION.md",
                   "pass_grid.py","score_pass_grid.py","PASS_GRID.md","matchers.py","score_combinations.py",
                   "reference.py","dfl_retime.py")])


def dest(key,seen):
    return OUT/TAG/(grid.tag(key,seen)+".json")


def report_row(e,by):
    codes=[]
    for field,person in (("from","track"),("t","other")):
        info=by[e["scene"],e[field]]
        if info[0]!=e[person]:
            raise ValueError("different owner at same input time")
        codes.append(info[1])
    return codes


def classify(refs,clocks,events,by):
    first=events["first"]["passes"]
    wide=events["wide"]["passes"]
    clocks5=clocks["methods"]["first"]
    clocks10=clocks["methods"]["wide"]
    times=("from","t")if clocks["ends"]else ("from",)
    primary=dict(pair(first,refs,times=times))
    retained=dict(pair(wide,refs,times=times))
    hits=set(retained.values())
    coverage=clocks10.get("levels")
    groups={k:[]for k in GROUPS}
    for ix,e in enumerate(first):
        row=report_row(e,by)
        if ix not in primary:
            groups["unlinked"].append(row)
        elif primary[ix]in hits:
            groups["shared"].append(row)
        else:
            groups["first"].append(row)
            if coverage is not None and coverage[2][primary[ix]]!="5":
                if row==[motion.KEEP]*2:
                    raise ValueError("a confirmed pass must have both contacts")
                groups["held"].append(row)
    if len(primary)!=clocks5["score"]["tp"] or len(hits)!=clocks10["score"]["tp"]:
        raise ValueError("different comparison population")
    totals={k:reasons(v)for k,v in groups.items()}
    if (totals["first"]["n"]+totals["shared"]["n"]!=clocks5["score"]["tp"]or
           totals["unlinked"]["n"]!=clocks5["score"]["fp"]):
        raise ValueError("unaccounted outputs")
    return totals


def reasons(records):
    keep=motion.KEEP
    drop=set(motion.SKIP)
    if any(len(r)!=2 or not set(r)<=set(motion.REASONS)for r in records):
        raise ValueError("unrecognized path")
    d={k:sum((a!=keep,b!=keep)==pair0 for a,b in records) for k,pair0 in (
        ("releaseOnly",(True,False)),("arrivalOnly",(False,True)),("neither",(True,True)),("accepted",(False,False)))}
    if sum(d.values())!=len(records):
        raise ValueError("incomplete accounting")
    d["n"]=len(records)
    d["anySmooth"]=sum("smooth"in x for x in records)
    d["onlySmooth"]=sum((set(x)&drop)=={"smooth"} for x in records)
    d["otherReason"]=d["n"]-d["accepted"]-d["onlySmooth"]
    for index,k in enumerate(END_KEYS):
        counts=Counter(r[index]for r in records)
        d.update({k+"_"+x:counts[x]for x in motion.REASONS})
    return d


def assess(key,seen,rev,prior,check_rev,stamp):
    original=grid.read(key,seen,prior)
    observed=motion.read(key,seen,rev)
    verified=score.checked(key,seen,check_rev)
    meta=load(grid.BASE/(key+".json"))
    _,groups=score.references(meta,seen)
    index={(a,b):rest for a,b,*rest in observed["rows"]}
    if len(index)!=len(observed["rows"]):
        raise ValueError("duplicate decisions")
    details={k:q["causes"] for k,q in observed["runs"].items()}
    results={}
    for tag,refs in groups.items():
        table=verified["results"][tag]
        reset=classify(refs,table,original["methods"],index)
        ends=table["ends"]
        windows=list(score.combos.windows(refs))if ends else None
        runs={k:score.score_method(q,refs,ends,windows) for k,q in observed["runs"].items()}
        control=table["methods"]["wide"]
        if runs["wide"]!={k:v for k,v in control.items()if k!="levels"}:
            raise ValueError("baseline changed")
        results[tag]=dict(**{k:table[k]for k in ("labels","heights","line","ends")},
                          gates=reset,methods=runs)
    return dict(key=key,title=meta["title"],seen=seen,details=details,results=results,version=stamp,
                predictions=file_hash(motion.target(key,seen)),prior=file_hash(score.dest(key,seen)))


def read(key,seen,stamp):
    d=load(dest(key,seen))
    if (d["key"],d["seen"],d["version"],d["predictions"],d["prior"])!=(
            key,seen,stamp,file_hash(motion.target(key,seen)),file_hash(score.dest(key,seen))):
        raise ValueError("incompatible time-window study")
    for q in d["results"].values():
        for m in q["methods"].values():
            if m["score"]["tp"]!=m["hits"].count("1")or q["labels"]!=len(m["hits"]):
                raise ValueError("incorrect hits")
        for f in q["gates"].values():
            if not 0<=f["onlySmooth"]<=f["anySmooth"]<=f["n"]:
                raise ValueError("invalid gate totals")
            for end in END_KEYS:
                if sum(f[end+"_"+name]for name in motion.REASONS)!=f["n"]:
                    raise ValueError("unexplained opportunity")
    return d


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("keys",nargs="*")
    args=cli.parse_args()
    if set(args.keys)-set(grid.games()):
        raise ValueError("unknown game")
    start=time.monotonic()
    rev,prior,check_rev,stamp=motion.version(),grid.version(),score.version(),version()
    for key,seen in grid.variants():
        if args.keys and key not in args.keys:
            continue
        where=dest(key,seen)
        if not where.exists():
            save(where,assess(key,seen,rev,prior,check_rev,stamp))
        d=read(key,seen,stamp)
        for tag,sc in d["results"].items():
            print(key,tag,*(sc["methods"][k]["score"]["tp"]for k in motion.ARMS),
                  "gap",sc["gates"]["first"]["onlySmooth"],sc["gates"]["first"]["n"],
                  round(time.monotonic()-start,2),flush=True)
    assert (rev,prior,check_rev,stamp)==(motion.version(),grid.version(),score.version(),version())


if __name__=="__main__":
    main()

