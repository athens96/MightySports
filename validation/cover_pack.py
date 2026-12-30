"""Export aggregate and per-match evidence only. No provider trajectories or fitted weights."""
from __future__ import annotations

from common import OUT,file_hash,load
from cover_score import TAG,RATES,RULES,GROUPS
import cover_replay as domestic
import euro_replay as europe

TAGS=[(TAG+"/"+str(hz),29)for hz in RATES]


def collect():
    runs={}
    code=file_hash(OUT/(TAG+"-implementation.json"))
    for rate in RATES:
        batch={group:[] for group in GROUPS}
        for path in sorted((OUT/TAG/str(rate)).glob("*.json")):
            row=load(path)
            if row.pop("code")!=code or list(row["rules"])!=list(RULES):
                raise ValueError("stale policy check")
            if path.stem!=row["game"] or row["hz"]!=rate:
                raise ValueError("different fixture")
            row.pop("input")
            batch[row["group"]].append(row)
        a={r["game"]:r for r in batch["A"]}
        if set(a)!=set(domestic.keys())or {r["game"]for r in batch["EU"]}!=set(europe.games()):
            raise ValueError("incomplete settings")
        for g in a.values():
            train=sorted(k for k,x in a.items() if set(g["clubs"]).isdisjoint(x["clubs"]))
            if g["train"]!=train:
                raise ValueError("club split")
        runs[str(rate)]=batch
    return runs


def flat(data,prefix=""):
    for k,v in data.items():
        if isinstance(v,dict):
            yield from flat(v,prefix+k+"_")
        else:
            yield prefix+k,v


def tables(d):
    out={k:[] for k in ("clubs","conditions","calibration","europe","visibility")}
    for groupings in d.values():
        for region in GROUPS:
            for row in groupings[region]:
                head={k:row[k]for k in ("game","title","hz")}
                if region=="A":
                    out["clubs"].append(dict(**head,clubs=" ".join(row["clubs"]),
                                           training=" ".join(row["train"]),trainingSize=row["trainSize"],**row["counts"]))
                    out["conditions"].extend(dict(**head,rule=k,**r)for k,r in row["rules"].items())
                    out["calibration"].extend(dict(**head,**r)for r in row["calibration"])
                else:
                    head.update(date=row["date"],area=row["area"])
                    out["europe"].extend(dict(**head,**dict(flat(q))) for q in row["halves"])
                    out["visibility"].extend(dict(**head,rule=k,**r)for k,r in row["rules"].items())
    return {"cover-"+name+".csv":rows for name,rows in out.items()}

