"""Report verified, deferred, retired and partially observed tennis results separately."""
from __future__ import annotations

from collections import Counter
from common import load, ratio
import slam_score as scoring
import slam_rules as law
import slam_points as points
import slam_review as review
import slam_index as index

TAGS=((scoring.TAG,scoring.TOTAL),(review.TAG,1))
LINKS=tuple(a+"_"+b for a,b in points.PAIRINGS)
ALL=("all","early","late","atp","wta","frenchopen","ausopen",*("-".join(k) for k in index.EDITIONS))


def groups(edition):
    year,tournament,gender=edition
    return "all",("late"if year=="2021"else "early"),gender,tournament,year+"-"+tournament


def added(rows):
    if not rows:
        return {}
    return {key:sum(q[key]for q in rows)for key in rows[0]}


def stream(records,name):
    players=[r["scores"][name]for r in records if name in r["scores"]]
    if not players:
        return None
    active=[r["scores"][name]for r in records if name in r["scores"]and r["status"]=="regular"]
    retirement=[r["scores"][name]for r in records if name in r["scores"]and r["status"]=="retired"]
    checks={}
    for stage in ("all","eligible","verified"):
        sub=[q for q in active if stage=="all"or q[stage]]
        data={k:sum(bool(v[k])for v in sub)for k in ("flow","terminal","clean","winner","games","exact")}
        lines={}
        for field in law.FIELDS:
            same,seen,error=[sum(v["checks"][field][i]for v in sub)for i in range(3)]
            lines[field]=dict(same=same,seen=seen,abs=error)
        counts=dict(n=len(sub),points=sum(v["n"]for v in sub),ties=sum(v["ties"]for v in sub),lines=lines,**data)
        if not counts["exact"]<=counts["games"]<=len(sub):
            raise ValueError("invalid score rates")
        checks[stage]=counts
    errors={k:sum(q["errors"][k]>0 for q in active)for k in points.CODES}
    return dict(listed=sum(name in r["available"]for r in records),matches=len(players),points=sum(v["n"]for v in players),
         rows=checks,reason=errors,retired=len(retirement),retPartial=sum(v["partial"]for v in retirement))


def correspondence(records,name):
    views=[d["links"][name]for d in records if name in d["links"]]
    out={}
    for flag in ("all","flow","exact","regular","clean"):
        tot=added([v for v in views if flag=="all"or v[flag]])
        rows=sum(flag=="all"or v[flag]for v in views)
        out[flag]=dict(n=rows,**tot)
    if sorted(v["n"]for v in out.values())!=[v["n"]for v in reversed(out.values())]:
        raise ValueError("non-nested tennis sets")
    return out


def summarize(rows):
    sources={k:stream(rows,k)for k in law.SOURCES}
    pair={k:correspondence(rows,k)for k in LINKS}
    return dict(matches=len(rows),status={key:sum(r["status"]==key for r in rows)for key in law.TERMINATION},
             streams=sources,links=pair,attempts=added([r["stats"]for r in rows if "stats"in r]))


def collect():
    edition=index.index()
    rev=scoring.version()
    docs=[scoring.checked(key,edition,rev)for key in edition["files"]]
    summaries={tag:summarize([r for r in docs if tag in groups(r["edition"])])for tag in ALL}
    review_data=review.checked()
    printed=review_data["checks"]
    ties=[dict(match=key,**r)for key,r in printed.items()if "stage"in r]
    if len(ties)!=7 or len(printed)!=125:
        raise ValueError("unexpected reviewed cells")
    guide=dict(total=len(printed),checked=sum(d["eligible"]for d in printed.values()),
             equal=sum(d["observed"]is True for d in printed.values()),cases=ties)
    return dict(tables=summaries,stored=edition["count"],official=guide,service=review_data["services"])


def rows_csv():
    g=index.index()
    rev=scoring.version()
    review_data=review.checked()["checks"]
    for key in sorted(g["files"]):
        r=scoring.checked(key,g,rev)
        year,event,league=r["edition"]
        p=review_data.get(key,{})
        for name in law.SOURCES:
            if name not in r["available"]and name!="beats":
                continue
            q=r["scores"].get(name,{})
            yield dict(id=key,season=year,draw=event,league=league,status=r["status"],source=name,
                listed=name in r["available"],**{k:v for k,v in q.items()if k not in ("checks","errors")},
                **{"issue_"+k:v for k,v in q.get("errors",{}).items()},
                **{"attempt_"+k:v for k,v in r["stats"].items()}if name=="hawk"else {},
                reviewed_page=p.get("page")if name=="beats"else None,
                sheet_agrees=p.get("tour")if name=="beats"else None,points_agree=p.get("observed")if name=="beats"else None)


def stats_csv(d):
    for tag,g in d["tables"].items():
        for code,data in g["streams"].items():
            if not data:
                continue
            for stage,val in data["rows"].items():
                for k,v in val["lines"].items():
                    yield dict(scope=tag,source=code,rule=stage,matches=val["n"],field=k,**v,
                               agreement=ratio(v["same"],v["seen"]),mean_absolute=ratio(v["abs"],v["seen"]))


def pairs_csv():
    g=index.index()
    rev=scoring.version()
    for key in g["files"]:
        q=scoring.checked(key,g,rev)
        for name,p in q["links"].items():
            yield dict(id=key,sources=name,**p)


if __name__=="__main__":
    info=collect()
    print("exports",len(list(rows_csv())),len(list(stats_csv(info))),len(list(pairs_csv())))
    print(info["official"]["checked"],info["tables"]["all"]["links"]["chart_hawk"]["clean"])

