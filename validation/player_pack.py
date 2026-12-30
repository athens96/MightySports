"""Compact anonymous role cards and chronological, per-game comparisons."""
from __future__ import annotations

import player_score as scores
import player_table as table
import player_bias as bias
import player_half
from player_half import require

TAGS=tuple((part.TAG,1)for part in (player_half,table,scores,bias))
TOPICS=("matches","features","roles","windows","gates","season","samples","predictions","errors",
        "pace","correction")
INFO=("date","match","team","role","identity","minutes","tip","otip")
KINDS=("seen","whole")


def pack_windows(rows):
    windows=[]
    for r in rows:
        a,b=[r[k]for k in KINDS]
        require(sum(a["area"])==a["visible"]<=b["visible"]==sum(b["area"])<=r["roster"],
                "zone coverage")
        windows.append([r["half"],r["slot"],r["roster"],*a["area"],*b["area"]])
    return windows


def to_profile(q):
    who={k:q[k] for k in INFO}
    views={}
    for hz,r in q["series"].items():
        views[hz]=dict(roster=r["roster"],seen=r["seen"],whole=r["whole"],windows=pack_windows(r["windows"]))
    return dict(who,reference=q["reference"],season=q["season"],series=views)


def collect():
    inputs=table.read()
    pages=scores.read()
    extras=bias.read()
    games=[{k:g[k]for k in ("key","title","date","aliases","frames")}for g in inputs["games"]]
    cards={}
    identity={}
    lookup={}
    for g in inputs["games"]:
        for r in g["rows"]:
            n=str(r["identity"])
            require(n not in cards or not any(q["match"]==r["match"]for q in cards[n]),"duplicate in game")
            require(r["match"]==g["key"]and g["date"]==r["date"],"appearance link")
            cards.setdefault(n,[]).append(to_profile(r))
            lookup[n,r["match"]]=r
            identity[r["match"],r["track"]]=r["identity"]
    require(len(cards)==inputs["identities"] and len(lookup)==len(identity)==623,"role identities")
    for records in cards.values():
        records.sort(key=lambda r:(r["date"],r["match"]))
    examples=[]
    for r in pages["dates"]:
        subject=lookup[str(r["unit"]),r["key"]]
        past=lookup[str(r["unit"]),r["prior"]]
        require(subject["date"]==r["date"] and past["date"]==r["until"]<subject["date"]
              and scores.field(subject) and scores.field(past) and
              identity[r["key"],r["track"]]==r["unit"],"unsupported forecast")
        examples.append({k:v for k,v in r.items()if k!="track"})
    return dict(games=games,cards=cards,people=inputs["people"],inventory=inputs["inventory"],
                outcomes=examples,**{k:v for k,v in pages.items()if k!="dates"},
                masks=extras["summary"],correction=extras["forecast"])


def split_windows(r,hz):
    source=r["series"][hz]
    for half,slot,n,*values in source["windows"]:
        out=dict(match=r["match"],identity=r["identity"],role=r["role"],hz=hz,half=half,
                 startMinute=slot*5,roster=n)
        for kind,a in zip(KINDS,(values[:3],values[3:]),strict=True):
            out[kind+"Lead"]=table.leader(a)
            for k,v in zip(("Left","Centre","Right"),a,strict=True):
                out[kind+k]=v
        yield out


def records(pack):
    return [q for group in pack["cards"].values()for q in group]


def bands(data,names):
    for r in data:
        out={k:v for k,v in r.items()if k not in names}
        for k in names:
            out[k+"Low"],out[k+"High"]=r[k]
        yield out


def tables(pack):
    out={key:[]for key in TOPICS}
    out["matches"]=[dict(key=g["key"],title=g["title"],date=g["date"])for g in pack["games"]]
    added=set()
    for r in records(pack):
        for hz,value in r["series"].items():
            info={k:r[k]for k in INFO}
            for name in KINDS:
                c=value[name]
                out["features"].append(dict(info,hz=hz,mode=name,roster=value["roster"],
                        **{"ref"+k.title():v for k,v in r["reference"].items()},
                        **{k:v for k,v in c.items()if k!="area"},left=c["area"][0],
                        centre=c["area"][1],right=c["area"][2]))
            out["windows"].extend(split_windows(r,hz))
        if r["identity"]not in added:
            out["samples"].extend(dict(identity=r["identity"],role=r["role"],source=k,**v)
                                   for k,v in r["season"].items())
            added.add(r["identity"])
    out.update(roles=pack["main"],gates=pack["window"],season=pack["profiles"],predictions=pack["outcomes"],
               errors=list(bands(pack["forecast"],["confidence"])),pace=pack["masks"],
               correction=list(bands(pack["correction"],["vsPeer","vsInput"])))
    return {"athlete-"+key+".csv":rows for key,rows in out.items()}

