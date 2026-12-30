"""Aggregate the same pass IDs across clocks without merging independent competitions."""
from __future__ import annotations
from collections import Counter

from common import load
import delivery_recheck as rerun
from delivery_recheck import require,change,gaps,span,tags,tuning,review,board
import distribution_totals as world
import delivery_display as display
import delivery_receiver_score as distance

TAGS=((world.TAG,2),(review.TAG,26),(tuning.TAG,1),(tags.TAG,1),(gaps.TAG,1),(rerun.TAG,1),(display.TAG,1),(distance.TAG,1))
SETS=("sport","seen","method")
TOTALS={"metrica":(3,2884),"elastic":(3,2031),"skill":(20,12450)}
FIELDS="ref passHit card covered single tp best sole samples controlled cases eligible context qualified top soloTop linked wrongType missing unknown".split()


def reduce_rows(rows,fields):
    grouped={}
    for r in rows:
        key=tuple(r[k]for k in fields)
        values=grouped.setdefault(key,Counter())
        item={k:v for k,v in r.items()if k not in fields}
        require(not values or set(values)==set(item),"same published fields")
        require(all(type(v)in (int,float)for v in item.values()),"numeric metrics")
        values.update(item)
    return [dict(**dict(zip(fields,key,strict=True)),**v)for key,v in grouped.items()]


def features():
    games=[]
    tags=[]
    sides=[]
    info=review.meta()
    code=review.version()
    for key in board.roster():
        row=review.read(key,code,info)
        token=dict(game=key,sport=row["origin"])
        games.append(dict(**token,**row["source"]))
        for y in row["placement"]:
            tags.append(dict(sport=row["origin"],**y))
        for result in row["results"]:
            for p in result["rows"]:
                if p["view"]!="seen"or p["gate"]!="600":continue
                sides.append(dict(**token,side=p["side"],seen=result["observed"],hz=result["rate"],
                    kind=p["kind"],**{k:p[k]for k in FIELDS}))
    for source,(n,refs)in TOTALS.items():
        targets=[g for g in games if g["sport"]==source]
        require((len(targets),sum(s["passCount"]for s in targets))==(n,refs),"pass totals")
    return dict(games=games,placement=reduce_rows(tags,("sport","kind","points")),sides=sides)


def decisions():
    trials,changes=tuning.read()
    volume=[]
    styles=[]
    scores=[]
    games=[]
    for item in trials:
        for t in item["trials"]:
            key=dict(sport=item["sport"],seen=item["seen"],method=t["method"])
            counts={**t["summary"],"delay":round(t["summary"]["delay"],7)}
            volume.append(dict(game=item["key"],**key,**counts))
            styles.extend(dict(**key,**q)for q in t["styles"])
            for q in t["metrics"]:
                scores.append(dict(**key,**q))
                if q["view"]=="seen"and q["gate"]=="600":
                    games.append(dict(**key,game=item["key"],kind=q["kind"],**{k:q[k]for k in FIELDS}))
    return dict(inputs=volume,checks=reduce_rows([{k:v for k,v in r.items()if k!="game"}for r in volume],SETS),
          labels=reduce_rows(styles,(*SETS,"view","kind")),
          metrics=reduce_rows(scores,(*SETS,"gate","view","kind")),fixtures=games,changes=changes)


def provider():
    games,changes=tags.read()
    records=reduce_rows([q for f in games for q in f["results"]],("seen","method","variant","level","kind"))
    for r in records:
        require(("history"in r)==bool(r["seen"]or r["method"]in span.MODES)and r["tp"]<=r["available"],
               "overlapping procedures only")
        if "history"in r:require(r["overlap"]<=min(r["tp"],r["history"]),"unique provider ids")
    return dict(agreement=reduce_rows([q for f in games for q in f["agreements"]],("kind","variant")),
        external=records,alternative=changes)


def spans():
    a=gaps.read()
    b=rerun.read()
    def unpack(data,field,extra=()):
        def parts():
            for q in data:
                base={k:q[k]for k in SETS}
                for r in (q[field]if extra else [q[field]]):
                    yield dict(**base,**r)
        return reduce_rows(parts(),(*SETS,*extra))
    require([tuple(t[k]for k in ("key",*SETS))for t in a]==[tuple(t[k]for k in ("key",*SETS))for t in b],
         "unchanged contact study")
    stages=unpack(a,"steps",("basis","kind"))
    for s in stages:
        require(all(s[k]>=s[w]for k,w in zip(gaps.STAGES,gaps.STAGES[1:])),"monotone eligibility")
    return dict(loss=stages,bounds=unpack(a,"trials",("gate","trial")),
      path=unpack(b,"trials",("gate","choice")),arrival=unpack(b,"summary"),
      consequence=unpack(b,"played",("basis","kind")))


def screens():
    fragments=display.read()
    stamps=distance.read()
    gates=reduce_rows([{k:v for k,v in t.items()if k!="key"}for t in fragments],(*SETS,"group"))
    def collect(name,params):
        return reduce_rows([dict(**{k:m[k]for k in SETS},**q)for m in stamps for q in m[name]],
               (*SETS,"middle","minimum",*params))
    checks=collect("readings",())
    outcomes=collect("results",("basis","kind"))
    for q in checks:
        require(q["known"]+q["unresolved"]==q["cards"]and
           q["noOpponent"]+q["outOfRange"]+q["outside"]==q["unresolved"]and
           q["reversed"]<=q["nearer"]<=q["filled"]<=q["outOfRange"]and q["others"]<=q["changed"]<=q["n"],
           "receiver observations")
    return dict(display=gates,receiver=checks,observed=outcomes)


def join(d):
    expected={"games":26,"placement":40,"inputs":184,"checks":16,"labels":576,"metrics":640,"fixtures":920,
        "sides":920,"changes":100,"agreement":10,"external":240,"alternative":100,
        "loss":88,"bounds":128,"path":160,"arrival":8,"consequence":80,"display":32,"receiver":64,"observed":256}
    require(all(len(d[k])==n for k,n in expected.items()),"complete result panels")
    for q in d["metrics"]:
        require(q["samples"]==TOTALS[q["sport"]][1],"same passes for all clocks")
        if q["gate"]!="600"or q["view"]!="seen":continue
        same=lambda x:all(q[a]==x[a]for a in (*SETS,"kind"))
        subset=[x for x in d["fixtures"]if same(x)]
        require(len(subset)==TOTALS[q["sport"]][0]and
            all(sum(x[k]for x in subset)==q[k]for k in FIELDS),"fixture-weighted totals")
        if q["method"]in ("first","native"):
            hz=5 if q["method"]=="first"else 10
            paired=[x for x in d["sides"]if x["hz"]==hz and
                all(q[a]==x[a]for a in ("sport","seen","kind"))]
            require(len(paired)==2*len(subset)and all(sum(x[k]for x in paired)==q[k]for k in FIELDS),
                "unchanged teams")
        for extra in d["consequence"]:
            if extra["basis"]=="actor"and same(extra):
                require((q["tp"],q["qualified"],q["best"],q["ref"])==
                    tuple(extra[k]for k in ("tp","pred","top","ref")),"same board prior")
        if q["sport"]=="skill":
            rows=[r for r in d["external"]if r["level"]=="eligible"and
                all(r[k]==q[k]for k in ("seen","method","kind"))]
            require(len(rows)==2 and all((r["pred"],r["attributed"])==(q["qualified"],q["tp"])for r in rows),
                    "same scored proposals")
    return d


def tournament(year):
    table=world.read(year)
    pages=world.paired.records.read(year)
    for t,p in zip(table["fixtures"],pages,strict=True):
        m=p["game"]
        require((t["match"],t["team"],t["rival"])==(m["match"],m["name"],m["other"]),"same aggregate and page")
        t["page"]=m["page"]
    return table


def collect():
    return dict(**join(dict(**features(),**decisions(),**provider(),**spans(),**screens())),
        cups=[tournament(year)for year in world.EDITIONS])


def csv_files(data):
    files={"delivery-"+k+".csv":rows for k,rows in data.items()if k!="cups"}
    for name,group in (("charts","source"),("teams","fixtures"),("connect","checks"),("scatter","offsets"),
         ("shared","outcomes"),("types","groups")):
        files["delivery-"+name+".csv"]=[dict({"year":c["year"]},**x)for c in data["cups"]
            for x in ([c[group]]if group=="source"else c[group])]
    require(len(files)==26 and all(files.values()),"table inventory")
    return files


if __name__=="__main__":
    print({k:len(v)for k,v in csv_files(collect()).items()})
