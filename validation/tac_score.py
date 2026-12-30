"""TACDEC (Kassab et al., doi:10.1145/3625468.3652166). Evaluate only the marked intervals."""
from __future__ import annotations

import argparse
from collections import Counter

from common import HERE,OUT,guard,load,save
import tac_run as app
import tac_source as src

TAG="tac-score"
CLOCKS=("paper","zero","trim","shared")
KINDS=("live","replay")
FRAME_KEYS=(*app.STATES,"people","ball","map","owner",*app.ACTIONS)
YEARS=(2021,2022)
SPLITS=("all","complete","partial","prior","without")
SHORT={"play":"P","repeat":"R","black":"B","frozen":"H","close":"C","off":"O"}


def revision():
    return guard(TAG,[HERE/k for k in ("tac_clock.py","tac_score.py","tac_run.py","tac_source.py","TACDEC.md")])


def indices(n,hz):
    # Packet PTS verified as exactly 40 ms on every clip in tac_source.
    return app.tac_clock.source_ids(n,hz)


def frames(analysis,meta,mode):
    streams=analysis["frames"]
    ticks=indices(meta["n"],app.MODES[mode])
    if len(ticks)!=len(set(ticks))or len(streams)!=len(ticks)or ticks[-1]>=meta["n"]:
        raise ValueError("misaligned samples")
    stamps={r["t"]:i for i,r in zip(ticks,streams,strict=True)}
    events=Counter((stamps[q["t"]],q["type"])for q in analysis["events"])
    by={}
    for i,r in zip(ticks,streams,strict=True):
        by[i]=dict(state=r["state"],people=int(bool(r["p"])),ball=int(bool(r["b"])),
                   map=int(bool(r["map"])),owner=int(r["owner"] is not None),
                   **{k:events[i,k] for k in app.ACTIONS})
    if sum(sum(f[k]for f in by.values())for k in app.ACTIONS)!=len(analysis["events"]):
        raise ValueError("lost events")
    return by


def interval(e,clock,n):
    """Inclusive source frame IDs normalized to the zero-based PTS table."""
    offset=0 if clock=="zero" else 1
    trim=int(clock=="trim")
    if clock not in CLOCKS:
        raise ValueError("clock")
    return max(0,e["start"]-offset+trim),min(n-1,e["end"]-offset-trim)


def labelled(clips,clock):
    out=[]
    for index,e in enumerate(clips["events"]):
        first,last=interval(e,clock,clips["n"])
        prior=e["kind"]=="replay" and any(q["kind"]=="live" and q["end"]<e["start"] for q in clips["events"][:index])
        out.append((index,first,last,e["kind"],e["partial"],prior))
    return out


def choose(q,kind,subset):
    if q["kind"]!=kind:
        return False
    if subset=="all":
        return True
    if subset in ("complete","partial"):
        return q["partial"]==(subset=="partial")
    if subset not in ("prior","without")or kind!="replay":
        raise ValueError("subset")
    return q["prior"]==(subset=="prior")


def describe(records):
    condition=Counter(r["state"]for r in records)
    stats={k:condition[k] for k in app.STATES}
    stats.update({k:sum(r[k] for r in records) for k in FRAME_KEYS if k not in app.STATES})
    if sum(condition.values())!=len(records)or set(condition)-set(app.STATES):
        raise ValueError("bad state")
    return dict(n=len(records),**stats)


def analyse(by,reference,clock,mask=None):
    valid=[i for i in by if mask is None or i in mask]
    out=[]
    seen=set()
    for idx,a,b,kind,partial,prior in labelled(reference,clock):
        chosen=[i for i in valid if a<=i<=b]
        if seen.intersection(chosen):
            raise ValueError("duplicate label")
        seen.update(chosen)
        rows=[by[i] for i in chosen]
        stats=describe(rows)
        out.append(dict(index=idx,kind=kind,partial=partial,prior=prior,
                        half=bool(rows)and stats["play"]*2>=stats["n"],
                        states="".join(SHORT[q["state"]]for q in rows),**stats))
    if len(seen)>len(valid)or sum(o["n"]for o in out)!=len(seen):
        raise ValueError("wrong sample count")
    return out


def paired(records,first="standard",second="detail"):
    a=records[first]
    b=records[second]
    result=[]
    for x,y in zip(a,b,strict=True):
        if any(x[k]!=y[k] for k in ("n","index","kind","partial","prior")):
            raise ValueError("different selection")
        counts=Counter((u=="P",v=="P") for u,v in zip(x["states"],y["states"],strict=True))
        if x["play"]!=counts[True,True]+counts[True,False] or y["play"]!=counts[True,True]+counts[False,True]:
            raise ValueError("wrong matched outcomes")
        result.append({**{k:x[k] for k in ("index","kind","partial","prior")},
            "n":x["n"],"both":counts[True,True],"first":counts[True,False],"second":counts[False,True],
            "neither":counts[False,False]})
    return result


def score(r,mode,reference,rev,signature):
    result=app.read(r,mode,rev)
    frame=frames(result,r,mode)
    shared=set.intersection(*(set(indices(r["n"],hz))for hz in app.MODES.values()))
    rows={c:analyse(frame,reference,c,shared if c=="shared"else None)for c in CLOCKS}
    for k in FRAME_KEYS:
        assert sum(q[k]for q in rows["paper"])<=describe(list(frame.values()))[k]
    return dict(key=r["key"],year=r["year"],game=r["game"],mode=mode,revision=signature,
                media=r["n"],samples=describe(list(frame.values())),clocks=rows)


def dest(row,mode):
    return OUT/TAG/mode/(row["key"]+".json")


def sum_rows(rows):
    n=sum(q["n"]for q in rows)
    block={k:sum(q[k]for q in rows)for k in FRAME_KEYS}
    hit={k+"Any":sum(q[k]>0 for q in rows)for k in FRAME_KEYS}
    assert sum(block[k]for k in app.STATES)==n
    return dict(n=n,sections=len(rows),active=sum(q["n"]>0 for q in rows),half=sum(q["half"]for q in rows),**block,**hit)


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--mode",nargs="+",choices=app.MODES,default=list(app.MODES))
    cli.add_argument("--year",nargs="+",type=int,choices=YEARS,default=YEARS)
    args=cli.parse_args()
    sig=revision()
    rev=app.revision()
    ground=src.labels()
    videos=src.sources()
    for year in args.year:
        for mode in args.mode:
            cases=[]
            for row in videos:
                if row["year"]!=year:
                    continue
                data=score(row,mode,ground[row["key"]],rev,sig)
                save(dest(row,mode),data)
                cases.extend(data["clocks"]["paper"])
            for kind in KINDS:
                s=sum_rows([q for q in cases if q["kind"]==kind])
                print(year,mode,kind,s,flush=True)


if __name__=="__main__":
    main()

