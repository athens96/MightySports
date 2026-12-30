"""Public summaries only. Never pool manual timing, estimates and official CSV events."""
from __future__ import annotations

from common import summarize, ratio
from matchers import describe
import endpoint_score as exam
import endpoint_labels as labels
import range_score as grid
import range_replay as replay
import range_followup as rest

TAGS=((exam.TAG,6),(grid.TAG,6),(rest.TAG,4))
BASE=rest.BASELINE
PLAN=rest.CANDIDATE


def checks(n,recovered,reference):
    if not (len(recovered)<=n and len(reference)<=n and len(recovered|reference)<=n):
        raise ValueError("outside denominator")
    return dict(same=len(recovered&reference),gained=len(recovered-reference),
                lost=len(reference-recovered),neither=n-len(reference|recovered))


def cells(data):
    return {k:sum(r[k]for r in data)for k in data[0]}


def hitset(data):
    ids={(match,j)for match,s in enumerate(data)for j in s["hits"]}
    if len(ids)!=sum(len(s["hits"])for s in data):
        raise ValueError("duplicate pass")
    return ids


def time_effect(values):
    if values[0]["clock"]is None:
        return None
    clocks=[v["clock"]for v in values]
    n=sum(q["n"]for q in clocks)
    sets={}
    for rule in labels.METHODS:
        sets[rule]={(i,j)for i,r in enumerate(clocks)for j in r["scores"][rule]["hit"]}
    reports={}
    for label,pairs in sets.items():
        sample=[r["scores"][label]for r in clocks]
        diff=[v for d in sample for v in d["raw"]]
        bounds=cells([d["byTime"]for d in sample])
        if bounds["0.6"]!=len(pairs)or len(diff)!=n:
            raise ValueError("bad bridge")
        reports[label]=dict(count=len(pairs),delta=describe(diff),tolerance=bounds,
                            **checks(n,sets["reviewed"],pairs))
    return dict(n=n,summary=reports)


def endpoints(rows,arm):
    sample=[r["methods"][arm]for r in rows]
    score=summarize(sample)
    primary=hitset([r["methods"]["native"]for r in rows])
    errors=cells([r["errors"]for r in sample])
    gates=cells([r["linked"]for r in sample])
    timing={}
    for j,label in enumerate(("from","t","latency"),1):
        timing[label]=describe([v[j]for r in sample for v in r["timing"]])
    sensitivity={k:[sum(r["sensitivity"][k][i]for r in sample)for i,_ in enumerate(exam.TOL)]
                 for k in sample[0]["sensitivity"]}
    if not score["tp"]==timing["t"]["n"]==sensitivity["both"][1]==errors["both"]:
        raise ValueError("pass timing mismatch")
    return dict(**score,vsNative=checks(score["ref"],hitset(sample),primary),errors=errors,linked=gates,
            timing=timing,checks=cells([r["checks"]for r in sample]),sensitivity=sensitivity,
            simultaneous=sum(v["simultaneousHits"]for v in sample),clock=time_effect(sample))


def alternative(rows,hz,primary):
    batch=[r["cells"][str(hz)]for r in rows]
    base=hitset([row["results"][row["native"]]for row in batch])
    items=[]
    for i,distance in enumerate(replay.RADII):
        series=[row["results"][i]for row in batch]
        score=summarize(series)
        paired=hitset(series)
        refs=score["ref"]
        gates={name:cells([p["gates"][name]for p in series])for name in grid.SAMPLES}
        if gates["both"]["passed"]!=score["tp"] or len(paired)!=score["tp"]:
            raise ValueError("different test result")
        items.append(dict(**score,radius=distance,vsRate=checks(refs,paired,base),vsNative=checks(refs,paired,primary),
               owners=sum(p["owners"]for p in series),contacts=sum(p["contacts"]for p in series),gates=gates))
    return dict(frames=sum(r["frames"]for r in batch),native=batch[0]["native"],items=items)


def group(source,series,extra):
    dist={}
    for k in exam.ENDS:
        row=[d for r in series for d in r["positions"][k]if d is not None]
        dist[k]=dict(**describe(row),near=sum(v<=.2 for v in row))
    meta=dict(simultaneous=sum(r["source"]["simultaneous"]for r in series),
             extra=sum(r["extra"]for r in series),passes=sum(r["source"]["passes"]for r in series),
             missing=sum(r["positions"]["missing"]for r in series),positions=dist)
    if source=="reread":
        for field in ("bridge","eligibility"):
            meta[field]=cells([r["source"][field]for r in series])
    methods={arm:endpoints(series,arm)for arm in exam.ARMS}
    start=hitset([s["methods"]["native"]for s in series])
    matrix={str(hz):alternative(extra,hz,start)for hz in replay.RATES}
    for hz,arm in grid.ARMS.items():
        v=matrix[str(hz)]
        if any(methods[arm][name]!=v["items"][v["native"]][name]for name in ("tp","pred","ref","vsNative")):
            raise ValueError("different match group")
    return dict(source=source,keys=[r["key"]for r in series],quality=meta,methods=methods,matrix=matrix)


def followup(rows):
    baseline=hitset([r["methods"][BASE]for r in rows])
    total=sum(r["total"]for r in rows)
    count=sum(r["known"]for r in rows)
    result={}
    for name in rows[0]["methods"]:
        sample=[r["methods"][name]for r in rows]
        score=summarize(sample)
        matching=hitset(sample)
        if score["ref"]!=count or len(matching)!=score["tp"]:
            raise ValueError("transfer sample mismatch")
        result[name]=dict(**score,vsPrevious=checks(count,matching,baseline),
                     conservative=ratio(len(matching),total),time=cells([r["time"]for r in sample]),
                     **{k:sum(r[k]for r in sample)for k in ("utc","wrong","shift")})
    return dict(keys=[x["key"]for x in rows],total=total,known=count,direct=sum(x["direct"]for x in rows),methods=result)


def collect():
    a,b,c=exam.version(),grid.version(),rest.version()
    scans={k:exam.checked(k,a)for k in labels.KEYS}
    radio={k:grid.checked(k,b)for k in labels.KEYS}
    others={k:rest.checked(k,c)for k in rest.KEYS}
    if set(scans)&set(others) or len(others)!=4:
        raise ValueError("same match in transfer")
    members={k:[k]for k in labels.KEYS}
    members.update(reread=labels.REREAD,sample=labels.SAMPLE)
    section={name:group(labels.group(choices[0]),[scans[k]for k in choices],[radio[k]for k in choices])
             for name,choices in members.items()}
    last={k:followup([d])for k,d in others.items()}
    last.update(all=followup(list(others.values())),direct=followup([d for d in others.values()if d["direct"]]))
    return dict(sets=section,transfer=last,baseline=BASE,plan=PLAN,
            names={k:r["title"]for k,r in {**scans,**others}.items()})


def base(d):
    return {k:d[k]for k in ("tp","pred","ref","fp","fn","precision","recall","f1")}


def prefix(tag,d):
    return {tag+"_"+k:v for k,v in d.items()}


def match_csv(d):
    for key in labels.KEYS:
        item=d["sets"][key]
        for arm,row in item["methods"].items():
            stamps={f"{k}_{round(1000*t)}ms":v for k,group in row["sensitivity"].items()
                    for t,v in zip(exam.TOL,group,strict=True)}
            yield dict(game=key,source=item["source"],mode=arm,**base(row),**stamps,
                   **row["checks"],**prefix("out",row["errors"]),**prefix("two_pass",row["linked"]),
                   **{f"{s}_{k}":v for s,group in row["timing"].items()for k,v in group.items()},
                   **prefix("vs_default",row["vsNative"]),instant_labels=item["quality"]["simultaneous"],
                   instant_hit=row["simultaneous"])


def timing_csv(d):
    for key in labels.REREAD:
        group=d["sets"][key]
        for mode,x in group["methods"].items():
            for clock,t in x["clock"]["summary"].items():
                yield dict(game=key,mode=mode,clock=clock,common_labels=x["clock"]["n"],
                      tp=t["count"],**prefix("vs_manual",t["delta"]),**prefix("tol",t["tolerance"]),
                      **{"new_manual_"+k:t[k]for k in ("gained","lost","same","neither")},
                      **prefix("bridge",group["quality"]["bridge"]),**prefix("outcome",group["quality"]["eligibility"]))


def radii_csv(d):
    for key in labels.KEYS:
        group=d["sets"][key]
        for hz,table in group["matrix"].items():
            for i,r in enumerate(table["items"]):
                yield dict(game=key,source=group["source"],hz=hz,metres=r["radius"],native=i==table["native"],
                       frames=table["frames"],owners=r["owners"],contacts=r["contacts"],**base(r),
                       **prefix("vs_rate",r["vsRate"]),**prefix("vs_default",r["vsNative"]),
                       **{k+"_"+s:v for k,steps in r["gates"].items()for s,v in steps.items()})


def transfer_csv(d):
    for key in rest.KEYS:
        row=d["transfer"][key]
        for mode,p in row["methods"].items():
            yield dict(game=key,mode=mode,main=mode==PLAN,direct=row["direct"],total=row["total"],
                   utc=p["utc"],**p["time"],**base(p),lower_recall=p["conservative"],
                   **p["vsPrevious"],wrong=p["wrong"],shift=p["shift"])


if __name__=="__main__":
    data=collect()
    print("exports",*(len(list(f(data)))for f in (match_csv,timing_csv,radii_csv,transfer_csv)))
    for k in ("all","direct",*rest.KEYS):
        q=data["transfer"][k]
        print(k,q["total"],q["known"],{s:[p["tp"],p["pred"],p["f1"]]for s,p in q["methods"].items()},q["methods"][PLAN]["vsPrevious"])

