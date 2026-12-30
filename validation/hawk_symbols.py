"""Read optional extra stroke suffixes, preserving the conservative first parse."""
from __future__ import annotations

from collections import Counter
import re
import numpy as np

from common import CACHE, HERE, OUT, guard, file_hash, save, load
import hawk_trace as h

TAG="hawk-symbols"
SIZE=136
START=re.compile(r"^c*([0456])[+;!^]*")
SYMBOL=re.compile(r"([fbrsvzopuylmhijktq])[+\-=;!^]*([0123]?)([789]?)[;!^]*")
FINAL=re.compile(r"([nwdxeg]?[#@]?|\*)$")


def version():
    return guard(TAG,[HERE/n for n in ("COURT_SYMBOLS.md","hawk_symbols.py","hawk_trace.py","COURT_TRACE.md")])


def path(k):
    return OUT/TAG/(k+".json")


def target(k):
    return CACHE/TAG/(k+".npz")


def signature(k,rev):
    return dict(code=rev,base=file_hash(h.path(k)))


def parse(text):
    header=START.match(text)
    if not header:
        return None
    # Must account for every character. No searching for a digit after a gap.
    cursor=header.end()
    found=[(int(header[1]),0)]
    while (hit:=SYMBOL.match(text,cursor))is not None:
        found.append((int(hit[2]or 0),int(hit[3]or 0)if len(found)==1 else 0))
        cursor=hit.end()
    end=FINAL.fullmatch(text[cursor:])
    if not end or len(found)==1 and end[1][:1]in tuple("nwdxeg"):
        return None
    return found


def immutable(old,new):
    keep=old!=0
    if old.shape!=new.shape or not np.array_equal(old[keep],new[keep]):
        raise ValueError("overwrote prior observations")


def attach(d,guide,score,roster):
    k=d["id"]
    ref,flip,tally=h.align(d["tour"],guide,score)
    raw,tr,_=h.inspect(k)
    records,_=h.rows.court_rows(roster,raw)
    c=Counter(parsed=0,counted=0,new=0,saved=0,labelled=0,linked=0)
    joined={}
    for j,p in enumerate(records):
        key=p.row["point_ID"]
        g=ref[tuple(map(int,key.split("_")[:3]))]
        if p.winner!=g.winner^flip or p.server!=g.server^flip:
            raise ValueError("changed player order")
        if p.attempt!=g.attempt or p.double:
            continue
        c["linked"]+=1
        before=h.notation(g.row)
        values=parse((g.row["2nd"]or g.row["1st"]).strip())
        if before:
            c["saved"]+=1
            if before!=values:
                raise ValueError("baseline annotation changed")
        if values is None:
            continue
        c["parsed"]+=1
        c["new"]+=not bool(before)
        c["labelled"]+=values[0][0]>0
        if key not in tr:
            continue
        strikes=h.loaded(tr[key])
        if not strikes or not h.corresponds(strikes[0][0],p.row,True):
            continue
        initial=strikes[0][0]
        if not h.contact(initial)or abs(initial[0])<8:
            continue
        ok=len(values)==len(strikes)and all(h.contact(v)and (v[0]*initial[0]>0)==(i%2==0)for i,(v,_)in enumerate(strikes))
        c["counted"]+=ok
        joined[j]=values,ok
    if c["linked"]!=tally["legal"]or c["saved"]!=d["counts"].get("parsed",0):
        raise ValueError("different baseline quantity")
    with np.load(h.target(k),allow_pickle=False)as z:
        serve=z["service"]
        rally=z["rally"]
    tags=np.zeros(len(serve),dtype="i1")
    labels=np.zeros((len(rally),2),dtype="i1")
    for i,a in enumerate(serve):
        if a[0]in joined:
            tags[i]=joined[int(a[0])][0][0][0]
    for i,r in enumerate(rally):
        if r[0]in joined:
            chain,ok=joined[int(r[0])]
            if ok:
                labels[i]=chain[int(r[1])-1]
    immutable(serve[:,-1],tags)
    immutable(rally[:,-2:],labels)
    c.update(chartServe=int(np.count_nonzero((serve[:,-2]>0)&(tags>0))),
             targets=int(np.count_nonzero(labels[:,0])),returns=int(np.count_nonzero(labels[:,1])))
    for short,full in (("chartServe","chartServe"),("targets","targets"),("returns","returns"),("counted","chartComplete")):
        if c[short]<d["counts"].get(full,0):
            raise ValueError("lost archived labels")
    return tags,labels,dict(c)


def checked(k,rev):
    d=load(path(k))
    if d["id"]!=k or d["signature"]!=signature(k,rev)or d["archive"]!=file_hash(target(k)):
        raise ValueError("different supplemental parser")
    return d


def paired():
    guide,rev,score,ids=h.records()
    for k,key in sorted(ids.items()):
        d=h.checked(k,key,guide,rev)
        if d["counts"].get("paired"):
            yield d,guide,score


def main():
    rev=version()
    total=Counter()
    roster=h.ix.runs()
    for d,guide,score in paired():
        k=d["id"]
        if not path(k).exists():
            tags,labels,c=attach(d,guide,score,roster[k])
            dest=target(k)
            dest.parent.mkdir(parents=True,exist_ok=True)
            part=dest.with_suffix(".partial.npz")
            np.savez_compressed(part,tags=tags,labels=labels)
            part.replace(dest)
            save(path(k),dict(signature=signature(k,rev),id=k,counts=c,archive=file_hash(dest)))
        total.update(checked(k,rev)["counts"])
        total["matches"]+=1
    if total["matches"]!=SIZE or total["saved"]!=14923 or total["linked"]!=24374:
        raise ValueError("different parse cohort")
    print(dict(total))


if __name__=="__main__":
    main()

