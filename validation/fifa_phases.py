"""Compare team tendencies. These are unmatched event sources, not timestamp-level labels."""
from __future__ import annotations

from collections import Counter

from common import ratio
from fifa_events import BLOCKS
from fifa_extract import require
import fifa_metrics as metrics

PRESS=("number","activity","rate","pressed","one","two")
METHODS={"pressures":PRESS,"direct":PRESS,"applied":PRESS,"directRate":PRESS,
         "highPress":PRESS+("highShape","highJoint")}
for _k in BLOCKS:
    METHODS[_k]=(_k+"Shape",_k+"Joint",_k+"Given")


def percent(a,b):
    return 100*a/b if b else None


def contrasts(r):
    c=r["observed"]["counts"]
    opp=Counter(r["counter"]["counts"])
    book=r["report"]
    t=book["totals"]
    p=book["phases"]
    allowed=c.get("judged",0)
    blocks=c.get("block",0)
    rivals=opp["totalpasses"]
    official=r["opponent"]["totals"]["passes"]
    enough=c.get("tight",0)
    truth=dict(pressures=t["pressures"],direct=t["direct"],
               applied=percent(t["pressures"],official),directRate=percent(t["direct"],official),
               highPress=p["pressHigh"],low=p["blockLow"],mid=p["blockMid"],high=p["blockHigh"])
    alternatives=dict(number=c["totalpressure"],activity=rivals,rate=percent(c["totalpressure"],rivals),
                      pressed=percent(c.get("under",0),allowed),one=percent(c.get("near",0),allowed),
                      two=percent(c.get("met",0),allowed))
    for key in BLOCKS:
        joint=c.get("tight"+key,0)
        alternatives[key+"Shape"]=percent(c.get(key,0),blocks)
        alternatives[key+"Joint"]=percent(joint,blocks)
        alternatives[key+"Given"]=percent(joint,enough)
    require(allowed<=opp["totalopen"] and blocks<=opp["totalknown"]and
            c.get("met",0)<=c.get("near",0)<=allowed,"defensive sample")
    return dict(game=r["game"],truth=truth,stages=alternatives,other=official,
                seen=c.get("defenceSample",0),opponent=rivals,usable=allowed,block=blocks,tight=enough)


def scenario(items,goal,method):
    records=[dict(game=r["game"],truth=r["truth"][goal],value=r["stages"][method])for r in items]
    a=[q["truth"]for q in records if q["value"]is not None]
    b=[q["value"]for q in records if q["value"]is not None]
    require(all(x is not None for x in a),"team comparison")
    return dict(n=len(a),ref=len(records),mean=metrics.show(metrics.mean(b)),
                primary=metrics.show(metrics.mean(a)),rho=metrics.association(a,b),
                order=metrics.order(records))


def score(rows):
    items=[]
    for r in rows:
        item=contrasts(r)
        r["match"]["block"]=dict(usable=item["usable"],block=item["block"],tight=item["tight"],
                               seen=item["seen"],opponent=item["opponent"])
        items.append(item)
    result={}
    data=[]
    for name,methods in METHODS.items():
        result[name]={}
        for key in methods:
            stats=scenario(items,name,key)
            result[name][key]=stats
            data.append(dict(year=rows[0]["year"],target=name,method=key,
                        **{k:v for k,v in stats.items()if k!="order"},
                        **{"pair_"+k:v for k,v in stats["order"].items()}))
    return dict(views=result,**{k:sum(p[k]for p in items)for k in ("seen","usable","block","tight")}),data

