"""Minimal de-identified, derived runner states for post-hoc examples.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from common import HERE, OUT, file_hash, guard, load, save
from retro_source import YEARS, require, slate
from retro_ledger import n, bases, finishers
import retro_credit as credit

FILE=OUT/"retro-moments"/"cases.json"


def reduce_case(block,metadata):
    decisions,swap,middle,_=credit.calls(block)
    require(swap==metadata["changed"] and middle==metadata["middle"])
    names={}
    def person(k):
        if not k:
            return 0
        return names.setdefault(k,len(names)+1)
    snapshots=[]
    for r in block:
        before=[person(p) for p in bases(r,"pre")]
        batting=person(r["batter"])
        after=[person(p) for p in bases(r,"post")]
        previous=snapshots[-1]["after"] if snapshots else before
        changed=[j+1 for j,(p,q) in enumerate(zip(previous,before,strict=True)) if p and q and p!=q]
        snapshots.append(dict(before=before,after=after,batting=batting,swaps=changed,
                              added=n(r,"runs"),outs=n(r,"outs_post")-n(r,"outs_pre"),
                              closed=r["outs_post"]=="3",complete=r["pa"]=="1",pitches=len(r["_pitches"])))
    actual=sorted(person(k) for r in block for k in finishers(r))
    def marks(key):
        who,points=decisions[key]
        return dict(ids=None if who is None else sorted(person(k)for k in who),rbi=points)
    first=marks("turn")
    alternative=marks("partial")
    official=sum(n(r,"rbi") for r in block)
    require(len(actual)==metadata["runs"] and
            (alternative["ids"]==actual)==(metadata["new"]=="same") and
            (first["ids"]==actual)==(metadata["old"]=="same"))
    require((alternative["rbi"]==official)==(metadata["rbiAfter"]=="same") and
            (first["rbi"]==official)==(metadata["rbiBefore"]=="same"))
    return dict(metadata,moves=snapshots,original=first,trial=alternative,reference=dict(ids=actual,rbi=official))


def build():
    changes=credit.read()["changes"]
    material=[]
    for year in YEARS:
        keys={d["game"] for d in changes if d["year"]==year}
        for match,rows,_ in slate(year,keys):
            samples=[q for q in changes if q["game"]==match["gid"]]
            for trial in samples:
                block=rows[trial["start"]-1:trial["stop"]]
                require(len(block)>1)
                material.append(reduce_case(block,trial))
    require(len(material)==len(changes))
    return material


def source():
    return dict(guard=guard("retro-moments",[HERE/"retro_moments.py"]),
                result=file_hash(credit.RESULT))


def read():
    data=load(FILE)
    require(data["source"]==source())
    return data["cases"]


if __name__=="__main__":
    cases=build()
    save(FILE,dict(source=source(),cases=cases))
    print(len(cases),sum(len(r["moves"]) for r in cases),"states")
