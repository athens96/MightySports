"""Independent counts and one-to-one spatial comparisons for the same corners, without time IDs."""
from __future__ import annotations

from collections import defaultdict

from common import HERE,OUT,save,load,guard,ratio,file_hash
from graph_geometry import assignment
from graph_numbers import merge
import corner_events as second
from corner_events import source,require,EDITIONS

TAG="corner-comparison"
ARMS=("end","next")
CONDITIONS=("same","opposite","later")
REFERENCE=("side","team")
RANGES=(1,2,5,10)
CATEGORIES={
   "total":("total","total"),"left":("left","left"),"right":("right","right"),
   "flipped":("left","right"),"sideControl":("right","left"),
   "short":("short","short"),"ten":("short","ten"),"twenty":("short","twenty"),
   "ground":("short","ground"),"area":("area","area"),
   "inswing":("inswing","inswing"),"outswing":("outswing","outswing"),
   "own":("own","own"),"other":("other","other"),"contact":("contact","contact"),
   "complete":("own","complete"),"incomplete":("other","incomplete")
}


def version():
    return guard(TAG,[HERE/p for p in ("CORNERS.md","CORNER_INPUT.md","CORNER_FILTER.md","CORNER_LIMITS.md",
             "corner_score.py","corner_events.py","corner_tables.py","corner_extract.py","graph_geometry.py",
             "graph_numbers.py","common.py")])


def path(year):return OUT/TAG/f"{year}.json"


def signature(year,base,rev):
    return dict(year=year,official=file_hash(source.path(year)),code=rev,
            other=[file_hash(second.path(year,x["id"]))for x in base])


def compare(rows,key,method):
    aa=[(q["first"][key],q["other"][method])for q in rows]
    b=[y-x for x,y in aa]
    n=len(b)
    t=sum(x for x,y in aa)
    u=sum(y for x,y in aa)
    return dict(n=n,first=t,other=u,gap=u-t,signed=ratio(sum(b),n),absolute=sum(map(abs,b)),
             mae=ratio(sum(map(abs,b)),n),same=b.count(0),nonzero=sum(not(x==y==0)for x,y in aa),
             exactPositive=sum(x==y and x>0 for x,y in aa),low=sum(z<0 for z in b),high=sum(z>0 for z in b),
             worst=max(map(abs,b),default=None))


def rotate(rows):
    groups=defaultdict(list)
    for item in rows:groups[item["code"]].append(item)
    mapping={}
    for group in groups.values():
        ordered=sorted(group,key=lambda q:q["game"])
        require(len({q["game"]for q in ordered})==len(ordered)>1,"at least two games per team")
        for a,b in zip(ordered,ordered[1:]+ordered[:1],strict=True):
            mapping[a["game"],a["code"]]=b
    require(len(mapping)==len(rows)==len({(b["game"],b["code"])for b in mapping.values()}),"other game permutation")
    return mapping


def actual(rows,mode,use_team,reverse=False):
    if mode in ("plot","end"):
        items=[(q["side"],q["point"],q["own"])for q in rows]
    elif mode=="next":
        items=[(q["side"],q["follow"]["point"],q["follow"]["own"])for q in rows if q["follow"]]
    else:raise ValueError("no such input")
    points=[]
    keys=[]
    for side,p,own in items:
        if p is None or (use_team and own is None):continue
        require(side in ("left","right"),"starting side")
        key=int((side=="right")!=reverse)
        points.append(p)
        keys.append(2*key+(int(own) if use_team else 0))
    return points,keys


def trial(base,other,mode,cond,team):
    require(base["code"]==other["code"]and (cond=="later")== (base["game"]!=other["game"]),"same or matched other fixture")
    a,j=actual(base["plot"],"plot",team)
    b,k=actual(other["observations"],mode,team,cond=="opposite")
    counts=dict(total=base["first"]["total"],target=base["first"]["contact"],located=len(a),
               available=other["other"]["total"],supplied=len(b),hits=0,errors=0.)
    prev=0
    for radius in RANGES:
        d=assignment(a,b,j,k,float(radius))
        require(prev<=len(d)<=min(len(a),len(b)),"increasing correspondence")
        prev=len(d)
        counts["hit"+str(radius)]=len(d)
        if radius==2:counts.update(hits=len(d),errors=sum(d))
    return counts


def collapse(scores):
    agg=merge(scores)
    require(agg["hits"]==agg["hit2"]<=min(agg["located"],agg["supplied"]),"counts")
    return dict(**agg,average=ratio(agg["errors"],agg["hits"]))


def evaluate(rows):
    other=rotate(rows)
    system={}
    events=[dict(game=r["game"],club=r["club"],code=r["code"],number=r["page"],first=r["first"],other=r["other"],
            nextGame=other[r["game"],r["code"]]["game"],test={})for r in rows]
    for mode in ARMS:
        system[mode]={}
        for key in REFERENCE:
            records={}
            summary={}
            for cond in CONDITIONS:
                totals=defaultdict(list)
                for r,e in zip(rows,events,strict=True):
                    u=r if cond!="later"else other[r["game"],r["code"]]
                    val=trial(r,u,mode,cond,key=="team")
                    totals[r["game"]].append(val)
                    e["test"][f"{mode}_{key}_{cond}"]=val
                require(set(totals)==set(range(1,65))and all(len(t)==2 for t in totals.values()),"two teams in every match")
                grouped=[collapse(v)for _,v in sorted(totals.items())]
                records[cond]=[r["hits"]for r in grouped]
                summary[cond]=collapse(q for v in totals.values()for q in v)
            for name,value in summary.items():
                dif=[x-y for x,y in zip(records["same"],records[name],strict=True)]
                value.update(more=sum(v>0 for v in dif),same=dif.count(0),less=sum(v<0 for v in dif))
                require(all(value[k]==summary["same"][k]for k in ("total","target","located","available","supplied")),
                         "control changes ordering, not total coverage")
            system[mode][key]=summary
    return dict(first=merge(q["first"]for q in rows),other=merge(q["other"]for q in rows),
          counts={tag:compare(rows,*cols)for tag,cols in CATEGORIES.items()},
          fixtures=events,spatial=system)


def pairs(year,base,rev):
    for g in base:
        clubs=second.read(year,g,rev)
        for i,(pdf,event)in enumerate(zip(g["teams"],clubs,strict=True)):
            require(pdf["code"]==event["code"],"pair by team")
            yield dict(game=g["no"],club=i,code=pdf["code"],page=pdf["page"],
                first=pdf["total"],other=event["counts"],plot=pdf["plot"],observations=event["observations"])


def read(year,rev):
    data=load(path(year))
    base=source.read(year,source.version())
    require(signature(year,base,rev)==data["signature"]and len(data["results"]["fixtures"])==128,"official corner summary")
    return data["results"]


def run():
    rev=version()
    records=second.version()
    for year in EDITIONS:
        if not path(year).exists():
            original=source.read(year,source.version())
            sig=signature(year,original,rev)
            tests=evaluate(list(pairs(year,original,records)))
            require(sig==signature(year,original,rev)and rev==version(),"same numeric edition")
            save(path(year),dict(signature=sig,results=tests))
        r=read(year,rev)
        print(year,r["counts"]["total"],r["spatial"]["end"]["side"]["same"],flush=True)


if __name__=="__main__":run()
