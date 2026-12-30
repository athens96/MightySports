"""Delivery numbers for USSF. Do not publish the tracking data or per-clip labels."""
from __future__ import annotations

from common import OUT,load
import ussf_score as s
import ussf_quality as q
import ussf_outcomes as out

TAG=s.TAG
TRANSFER=out.TAG
EXPECTED={"women":(985,103381,50),"men":(991,104628,49)}


def collect():
    qa=load(OUT/q.TAG/"quality.json")
    if qa["version"]!=q.signature():
        raise ValueError("different source verification")
    ver=s.version()
    res={}
    proof=out.signature(out.version())
    for cohort in q.GROUPS:
        truth=qa["groups"][cohort]
        info=truth["arrays"]
        n,frames,count=EXPECTED[cohort]
        if (info["segments"],info["frames"],info["success"])!=EXPECTED[cohort]:
            raise ValueError("different selected samples")
        if truth["overlapElsewhere"] or truth["sharedFrames"] or truth["duplicateSegments"]:
            raise ValueError("overlapping evaluation sequences")
        arms=s.read(cohort,ver)["arms"]
        risk=load(OUT/out.TAG/f"{cohort}.json")
        if (risk["version"]!=proof or risk["training"]==cohort or risk["group"]!=cohort
                or set(arms)!=set(s.SETTINGS)):
            raise ValueError("inconsistent transfer")
        for arm,entry in arms.items():
            group=entry["cells"]
            summary=entry["stats"]
            if summary["checks"]!=4*n or arm!="first" and summary["frames"]!=frames:
                raise ValueError("partial replay")
            for role in s.VIEWS:
                for h in map(str,s.CUTS):
                    total=group["all"]["views"][role][h]
                    if not (0<=total["only"]<=total["top"]<=total["eligible"]<=total["advance"]<=total["regain"]<=n):
                        raise ValueError("counter cue count")
                    for split in (("clean","warnings"),("tag","rest")):
                        if any(sum(group[g]["views"][role][h][k]for g in split)!=total[k] for k in s.FEATURES):
                            raise ValueError("missing partition")
            if group["all"]["n"]!=n or group["tag"]["n"]!=count or group["warnings"]["n"]!=truth["warnings"]:
                raise ValueError("quality and label totals")
        for stamp,r in risk["trial"].items():
            if (r["n"]+r["excluded"],r["tag"]+r["missing"])!=(n,count):
                raise ValueError("outcome denominator")
            if stamp!="0" and r["n"]!=arms["native"]["cells"]["all"]["views"]["shape"][stamp]["available"]:
                raise ValueError("horizon mismatch")
            if any(not 0<=item["all"][k]<=1 for item in r["models"].values() for k in ("auc","ap","brier","average")):
                raise ValueError("invalid forecast")
        facts={k:v for k,v in truth.items()if k!="arrays"}
        facts.update({k:info[k]for k in ("segments","success","reused","adjacent","ids","geometry","players")})
        res[cohort]=dict(quality=facts,arms=arms,outcomes=risk["trial"])
    return res


def desk_rows(groups):
    for dataset,d in groups.items():
        for kind,t in d["arms"].items():
            for name,v in t["cells"].items():
                for orientation,cut in v["views"].items():
                    for h,cell in cut.items():
                        r=dict(cell)
                        if orientation=="either":
                            r["free"]=r["controlled"]=None
                        yield dict(dataset=dataset,input=kind,subset=name,orientation=orientation,
                               seconds=int(h)//10 if h!="999"else "full",n=v["n"],**r)


def risk_rows(groups):
    for dataset,d in groups.items():
        for clock,v in d["outcomes"].items():
            for name,results in v["models"].items():
                for horizon,r in results.items():
                    delta={}
                    if horizon=="all"and name=="shape":
                        for m in ("auc","brier"):
                            delta[m+"_delta_low"],delta[m+"_delta_high"]=v["interval"][m]
                    yield dict(training="women" if dataset=="men"else "men",evaluation=dataset,
                        seconds=int(clock)//10,method=name,subset=horizon,training_n=v["training"],
                        training_tag=v["trainingTag"],**r,**delta)


def quality_rows(groups):
    for dataset,q in groups.items():
        r=q["quality"]
        for name,trial in q["arms"].items():
            x=trial["stats"]
            yield dict(dataset=dataset,**{k:v for k,v in r.items() if k!="group" and not isinstance(v,dict)},
                       **r["shape"],**{k:v for k,v in r["geometry"].items()if k!="ratioQuantiles"},
                       arm=name,processed=x["frames"],checks=x["checks"],**x["tracker"])


if __name__=="__main__":
    data=collect()
    for make in (desk_rows,risk_rows,quality_rows):
        print(make.__name__,len(list(make(data))))

