"""Pair the same cross-source positions under four fixed, game-independent rules."""
from math import isclose

import facing as check
from graph_numbers import continuous,merge,require
from facing import TREATMENTS,match,VIEWS

TAG=check.TAG


def outcomes(samples,ref):
    out={}
    for method in TREATMENTS:
        batch=[q["conditions"][method]for q in samples]
        old=[q["conditions"]["original"]for q in samples]
        count=merge(batch,("turn","selectionChange","pressChange","supportChange","available"))
        pairs=merge((r["pairs"]for r in batch),VIEWS)if all(q["pairs"]for q in batch)else {
            k:sum(q["pairs"].get(k,0)for q in batch)for k in VIEWS}
        dist=[r["distance"]for r in batch]
        summary=continuous(dist)
        require(all((u["distance"]is None)==(v is None)for u,v in zip(old,dist,strict=True)),"same ball availability")
        require(max(pairs.values())<=ref["picture"]["reference"]and summary["n"]==ref["space"]["all"]["0"]["n"],
                "matching populations")
        shifts=0
        better=worse=unchanged=0
        for prev,next_value in zip(old,dist,strict=True):
            if next_value is None:continue
            shifts+=int(next_value>50.)
            before=prev["distance"]
            if next_value<before-.001:better+=1
            elif next_value>before+.001:worse+=1
            else:unchanged+=1
        require(better+worse+unchanged==summary["n"],"paired distance change")
        out[method]=dict(**summary,**count,**pairs,far=shifts,better=better,worse=worse,unchanged=unchanged)
    original=out["original"]
    require(original["ref"]==ref["picture"]["original"]and original["rotated"]==ref["picture"]["rotate"] and
          all(v is None and original[k]is None or v is not None and isclose(original[k],v)
               for k,v in ref["space"]["all"]["0"].items()),"original metrics")
    return out


def collect(games,parts):
    rev=check.version()
    batches={}
    for g,ref in match.pairings():
        z=check.read(g,ref,rev)
        batches[ref["id"]]=z
    for game in games:
        g=game["card"]
        v=batches[g["id"]]["directions"]
        require(g["windows"]==v["n"]and v["positive"]+v["negative"]+v["empty"]==v["n"]and
                g["events"]==v["events"]and g["windows"]-g["events"]==v["repeated"],"same candidate universe")
        g.update(periods=v["halves"],locked=v["locked"],reversed=v["reversed"],turned=v["initial"],noDirection=v["empty"])
    for split,d in parts.items():
        sample=[batches[g["card"]["id"]]for g in games if split=="all"or g["card"]["split"]==split]
        directions=merge(q["directions"]for q in sample)
        directions["games"]=sum(q["directions"]["reversed"]>0 for q in sample)
        d["directions"]=directions
        for scope,stop in zip(match.SCOPES,(2,4),strict=True):
            for kind,record in d[scope].items():
                items=[r for q in sample for r in q["records"]if r["kind"]==kind and r["period"]<=stop]
                require(len(items)==record["n"],"linked and checked")
                record["direction"]=outcomes(items,record)


def csv_rows(parts):
    rows=[]
    for split,part in parts.items():
        for scope in match.SCOPES:
            for kind,q in part[scope].items():
                for name,study in q["direction"].items():
                    rows.append(dict(split=split,scope=scope,kind=kind,method=name,windows=q["n"],
                             people=q["picture"]["reference"],**study))
    return rows
