"""Score the three independent replays of the same tournament identities."""
from __future__ import annotations

from collections import Counter

from common import HERE, OUT, guard, load, save
import slam_index as index
import slam_points as points
import slam_rules as rules

TAG="slam-result"
TOTAL=1270


def version():
    return guard(TAG,[HERE/k for k in ("slam_rules.py","slam_points.py","slam_score.py","slam_index.py","SLAM.md")])


def path(key):
    return OUT/TAG/(key+".json")


def signature(key,edition,rev):
    return dict(digest=edition["files"][key],index=edition["signature"],code=rev)


def checked(key,edition,rev):
    r=load(path(key))
    if r["key"]!=key or r["signature"]!=signature(key,edition,rev):
        raise ValueError("different point source")
    return r


def audit(row):
    for name,rec in row["scores"].items():
        if rec["used"]+rec["errors"]["range"]!=rec["n"] or rec["verified"]and not rec["eligible"]:
            raise ValueError("unexplained lost point")
        if rec["eligible"]and rec["winner"]is None or rec["exact"]and not rec["games"]:
            raise ValueError("result contradiction")
        for field,(same,seen,error)in rec["checks"].items():
            if not 0<=same<=seen<=2 or error<seen-same:
                raise ValueError("player denominator "+field)
    for key,p in row["links"].items():
        a,b=key.split("_")
        if not p["legal"]<=p["attempt"]<=p["known"]<=p["same"]<=p["keys"]<=min(p["left"],p["right"]):
            raise ValueError("point pair not one-to-one")
        if p["regular"]:
            # Equal winner/server sequences must force exactly the same set scores.
            for field in ("winner","games","exact","ties","sets"):
                if row["scores"][a][field]!=row["scores"][b][field]:
                    raise ValueError("equal streams disagree on "+field)


def run():
    rev=version()
    guide=index.index()
    listing=index.runs()
    summary=Counter()
    for key in guide["files"]:
        if not path(key).exists():
            row,records=points.build(index.linked(key,guide),listing)
            audit(row)
            save(path(key),dict(**row,signature=signature(key,guide,rev)))
        r=checked(key,guide,rev)
        audit(r)
        summary["tour"]+=1
        summary[r["status"]]+=1
        for name,rec in r["scores"].items():
            summary[name+"-points"]+=rec["n"]
            summary[name+"-regular"]+=r["status"]=="regular"
            if rec["verified"]:
                summary[name+"-checked"]+=1
                summary[name+"-same"]+=rec["exact"]
        for name,pair in r["links"].items():
            summary[name+"-clean"]+=pair["clean"]
    if (summary["tour"]!=TOTAL or summary["beats-points"]!=guide["count"]["beatPoints"]
            or summary["chart-points"]!=guide["count"]["chartPoints"]):
        raise ValueError("incomplete point replay")
    print(dict(summary))


if __name__=="__main__":
    run()

