"""25 Hz transfer to remaining matches. No receipt timestamps assumed for these four games."""
from __future__ import annotations

from common import OUT, RAW, HERE, load, save, file_hash, guard, rates, ratio
from feeds import BASE, DFL, singleton
from matchers import pair
import dfl_retime as retime
import endpoint_score as assay
import range_replay as replay
import playback

TAG="fixed-more"
KEYS=("J03WOH","J03WOY","J03WQQ","J03WR9")
BASELINE="25-0.55"
CANDIDATE="25-1.15"


def version():
    return guard(TAG,[HERE/k for k in ("RANGE_FOLLOWUP.md","RANGE_TEST.md","range_followup.py","range_replay.py",
       "endpoint_score.py","endpoint_labels.py","reference.py","matchers.py","dfl_retime.py","feeds.py","playback.py")])


def signature(key,rev):
    paths=[replay.file(key,25),RAW/"sportec"/(key+".parquet"),singleton(DFL,"*03_02*"+key+".xml"),
           *(playback.path(key,hz,False)for hz in replay.RATES)]
    return dict(code=rev,files=[file_hash(p)for p in paths])


def prepare(key,prior,impl):
    if key not in KEYS or key in replay.KEYS:
        raise ValueError("unknown transfer")
    if not replay.file(key,25).is_file():
        replay.run(key,25,prior,impl)
    record=replay.checked(key,25,prior)
    methods={"25-"+str(entry["radius"]):entry["passes"]for entry in record["results"]}
    for hz in replay.RATES:
        seq=load(playback.path(key,hz,False))
        if seq["version"]["impl"]!=impl or seq["version"]["inputs"]!=file_hash(BASE/(key+".json")):
            raise ValueError("engine version")
        ps=[{k:r[k]for k in ("scene","side","track","other","from","t","known")} for r in seq["events"]if r["type"]=="pass"]
        if hz==25:
            if ps!=methods[BASELINE]:
                raise ValueError("different pass list")
        else:
            methods[str(hz)]=ps
    if CANDIDATE not in methods:
        raise ValueError("declared test unavailable")
    return methods


def compare(meta,methods,sig):
    k=meta["key"]
    original=retime.dfl(meta)["passes"]
    direct,paired=retime.connect(meta,original,retime.events(RAW/"sportec"/(k+".parquet")))
    if direct!=(k!="J03WR9") or any(a["id"]!=b["id"]for a,b in paired):
        raise ValueError("alignment mismatch")
    refs=[b for a,b in paired]
    observed={}
    bounds=assay.limits(meta)
    for arm,items in methods.items():
        negatives=assay.controls(meta,bounds,items)
        matched=pair(items,refs)
        offsets=pair(items,[a for a,_ in paired])
        measure=rates(len(matched),len(items),len(refs))
        observed[arm]=dict(**measure,hits=sorted(j for _,j in matched),
            conservative=ratio(len(matched),len(original)),utc=len(offsets),
            time={str(w):len(pair(items,refs,w))for w in assay.TOL},
            **{name:len(pair(e,refs))for name,e in negatives.items()})
    return dict(key=k,title=meta["title"],direct=direct,total=len(original),known=len(refs),methods=observed,signature=sig)


def dest(key):
    return OUT/TAG/(key+".json")


def checked(key,rev):
    doc=load(dest(key))
    if doc["key"]!=key or doc["signature"]!=signature(key,rev):
        raise ValueError("different transfer signature")
    return doc


def main():
    current=version()
    prior=replay.version()
    impl=playback.versions()
    tests={k:prepare(k,prior,impl)for k in KEYS}
    for key,methods in tests.items():
        if not dest(key).exists():
            sig=signature(key,current)
            doc=compare(load(BASE/(key+".json")),methods,sig)
            if sig!=signature(key,current):
                raise ValueError("input drift")
            save(dest(key),doc)
        row=checked(key,current)
        print(key,row["known"],{k:[r["tp"],r["pred"]]for k,r in row["methods"].items()},flush=True)


if __name__=="__main__":
    main()

