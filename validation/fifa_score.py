"""Evaluate team distances, rankings and team profile differences after the split is fixed."""
from __future__ import annotations

import time

from common import CACHE, HERE, OUT, file_hash, guard, save, load
from fifa_extract import require, EDITIONS
from fifa_models import path as predictions, WEIGHTS, read_model, version as fit_revision, PENALTY, MINIMUM
import fifa_reference as official
import fifa_events as inputs
import fifa_merge
import fifa_phases
import fifa_metrics
import fifa_players
import fifa_gaps

TAG="fifa-score"
FILES=("cup-source","cup-areas","cup-sizes","cup-changes","cup-players","cup-ranks","cup-press")


def version():
    return guard(TAG,[HERE/f for f in ("fifa_metrics.py","fifa_merge.py","fifa_phases.py",
                                       "fifa_players.py","fifa_gaps.py","fifa_score.py","FIFA_STUDY.md")])


def path(year):
    return OUT/TAG/f"{year}.json"


def table(name,year):
    return CACHE/TAG/f"{name}-{year}.json"


def signature(year):
    return dict(year=year,code=version(),ref=file_hash(official.path(year)),
                model=file_hash(WEIGHTS),forecast=file_hash(predictions(year)),
                features={v["id"]:file_hash(inputs.path(v["id"]))for v in official.fixtures(year).values()})


def quality_record(t):
    d=t["match"]
    info=d["block"]
    return dict(year=t["year"],game=t["game"],id=t["id"],team=d["team"],country_in_both=t["overlap"],
                players=d["entered"],paired=d["shared"],offerMissing=len(d["offers"]),
                pairDiff=len(d["roster"]),officialRemainder=d["officialOwn"],
                statsOwn=d["own"],goalDifferences=len(d["scoring"]),score=d["score"],
                evaluated=info["usable"],observed=info["seen"],block=info["block"],tight=info["tight"])


def location_records(t):
    d=t["match"]
    for role,conditions in d["zones"].items():
        for i,q in enumerate(conditions):
            if not q["gaps"]:continue
            for measurement,r in q["gaps"].items():
                options={k+"_delta":None if v is None else round(v-r["reference"],6)
                         for k,v in r.items() if k!="reference"}
                yield dict(year=t["year"],game=t["game"],team=d["team"],
                           status=role,region=i,measure=measurement,**{"n_"+k:v for k,v in q["n"].items()},
                           **options)


def calculate(year):
    source=signature(year)
    book=read_model(fit_revision())
    rows,clips,inspected=fifa_merge.join(year)
    shape,sizes,change=fifa_gaps.score(rows)
    actors,persons,teams=fifa_players.score(rows)
    stages,press=fifa_phases.score(rows)
    require(inspected["samples"]["assessed"]==stages["seen"]and
            actors["line"]["methods"]["picture"]["people"]==inspected["counts"]["assessed"],
            "person and pressure accounting")
    require(all(t["match"]["ranks"] for t in rows),"leader sets")
    data=([quality_record(t)for t in rows],[q for r in rows for q in location_records(r)],
          sizes,change,persons,teams,press)
    coverage=book["geometry"]
    published=dict(audit=inspected,geometry=shape,players=actors,phases=stages,fixtures=clips,
                   train=dict(year=EDITIONS[0],minimum=MINIMUM,penalty=PENALTY,draws=fifa_metrics.REPS,
                              participants=book["persons"]["n"],signature=source["model"],
                              variables=[len(book[k])for k in ("base","extra","shape")],
                              samples={r:[s["width"]["n"]for s in values] for r,values in coverage.items()}))
    return source,published,dict(zip(FILES,data,strict=True))


def read(year):
    data=load(path(year))
    require(data["source"]==signature(year) and set(data["tables"])==set(FILES),
            "unexpected table or experiment")
    for k,digest in data["tables"].items():
        require(file_hash(table(k,year))==digest, "cup table differs")
    return data["dashboard"]


def run():
    t=time.monotonic()
    for year in EDITIONS:
        source,data,items=calculate(year)
        checks={}
        for key,rows in items.items():
            p=table(key,year)
            require(rows,"empty export")
            save(p,rows)
            checks[key]=file_hash(p)
        save(path(year),dict(source=source,dashboard=data,tables=checks))
        require(read(year)==data,"file roundtrip")
        print(year,data['audit']["counts"],{k:len(v)for k,v in items.items()},
              round(time.monotonic()-t,2),flush=True)


if __name__=="__main__":
    run()

