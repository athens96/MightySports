"""Cross-check all four panels, original counters and individual totals without filling any omissions."""
from __future__ import annotations
from collections import Counter
import time
import numpy as np

from common import HERE,CACHE,OUT,guard,file_hash,save,load
import distribution_input as charts
from distribution_input import roster,require,source,EDITIONS

TAG="delivery-index"
FAMILIES=("feet","hand","throw")


def version():
    return guard(TAG,[HERE/k for k in ("DISTRIBUTION_INPUT.md","distribution_input.py",
        "distribution_index.py","fifa_reference.py","common.py")])


def path(year):return CACHE/TAG/f"{year}.json"


def signature(year):
    return dict(year=year,code=version(),lookup=roster.version(),input=charts.version(),
            source=file_hash(roster.path(year)),diagrams=[file_hash(charts.path(year,i))for i in range(1,65)])


def point(x,y):
    return [(100.-y)*1.05,x*(68/70)]


def panel(data):
    require(data["fields"][-1]==[0,0,70,100]and data["middle"]==1,"70 x 100 rotated drawing")
    lines=data["vectors"]
    markers=data["dots"]
    require(len(lines)==len(markers),"dot count")
    for d,s in zip(sorted(markers),sorted(x[:3]for x in lines),strict=True):
        require(d[0]==s[0]and max(abs(x-y)for x,y in zip(d,s,strict=True))<.0001,"same colour and centre")
    return Counter(tuple(row)for row in lines)


def convert(pictures):
    counts=Counter()
    data=[]
    require(len(pictures["panels"])==len(pictures["digits"])==4 and
        all(len(a)==1 and 0<=a[0]<150 for a in pictures["digits"]),"numeric counters")
    for i,name in enumerate(FAMILIES):
        sheet=pictures["panels"][i]
        counts.update(panel(sheet))
        for success,x,y,u,v in sheet["vectors"]:
            a=point(x,y)
            b=point(u,v)
            require(all(-.2<p[0]<105.2 and -.2<p[1]<68.2 for p in (a,b)),"diagram bounds")
            data.append(dict(form=name,ok=success,start=a,end=b))
    require(counts==panel(pictures["panels"][-1]),"combined plot must match all three panels")
    return data


def positions(m,team):
    lineup=load(roster.sb_path(m["id"],"lineups"))
    ref=next(r for r in lineup if r["team_id"]==team["code"])
    return {s["player_id"]:{p["position"]for p in s["positions"]}for s in ref["lineup"]
        if any(p["position"]=="Goalkeeper"for p in s["positions"])}


def inside(p):
    return 0<=p[0]<=105 and 0<=p[1]<=68


def check(m,t,p):
    require(t["code"]==p["team"],"same side in source")
    rows=convert(p)
    people=positions(m,t)
    active=[q for q in t["players"]if q["id"]in people]
    require(1<=len(people)<=2 and len(people)==len(active)and all(q["active"]for q in active),
            "every listed keeper mapped")
    sums={k:sum(r[k]for r in active)for k in ("complete","passes","attempt","lines","passBreak")}
    form={}
    for j,k in enumerate(FAMILIES):
        subset=[r for r in rows if r["form"]==k]
        form[k]=len(subset)
        form[k+"Ok"]=sum(r["ok"]for r in subset)
        form[k+"Printed"]=p["digits"][j][0]
    q=dict(keepers=len(active),mixed=int(any(len(v)>1 for v in people.values())),**sums,**form,
        charts=len(rows),ok=sum(r["ok"]for r in rows),printed=sum(q[0]for q in p["digits"][:3]),
        lineNumber=p["digits"][3][0],outsideStart=sum(not inside(r["start"])for r in rows),
        outsideEnd=sum(not inside(r["end"])for r in rows),
        fine=sum(max(abs(z-round(z,2))for z in r["start"]+r["end"])<=1.e-4 for r in rows))
    require(q["charts"]==sum(q[k]for k in FAMILIES)and q["ok"]==sum(q[k+"Ok"]for k in FAMILIES),
        "panel totals")
    marker=dict(id=m["id"],year=m["year"],slot=m["slot"],match=m["no"],page=p["number"],
         team=t["code"],name=t["listed"],other=next(a["listed"]for a in m["teams"]if a["code"]!=t["code"]))
    return dict(game=marker,stats=q,roles=sorted(people),rows=rows)


def read(year):
    data=load(path(year))
    require(data["signature"]==signature(year),"keeper charts unchanged")
    rows=data["rows"]
    require(len(rows)==len({(q["game"]["id"],q["game"]["team"])for q in rows})==128,"all team-games")
    return rows


def main():
    inventory=source.candidates()
    for year in EDITIONS:
        if not path(year).exists():
            sig=signature(year)
            rows=[]
            for m in roster.read(year,sig["lookup"]):
                figures=charts.read(m,inventory,sig["input"])
                rows.extend(check(m,t,r)for t,r in zip(m["teams"],figures,strict=True))
            require(sig==signature(year),"same charts at end")
            save(path(year),dict(signature=sig,rows=rows))
        doc=read(year)
        stats=Counter()
        for row in doc:stats.update(row["stats"])
        print(year,len(doc),dict(stats),flush=True)


if __name__=="__main__":main()

