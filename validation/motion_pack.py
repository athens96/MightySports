"""Causal comparisons with bootstrapped matches. Only aggregate counts reach the UI."""
from __future__ import annotations

from collections import defaultdict

import pass_motion as m
import score_motion as scoring
import pass_pack as grid

TAG=scoring.TAG


def groups():
    data=defaultdict(list)
    stamp=scoring.version()
    for k,seen in m.g.variants():
        d=scoring.read(k,seen,stamp)
        for tag,q in d["results"].items():
            data[tag].append(dict(key=k,title=d["title"],details=d["details"],**q))
    if any((len(data[k]),sum(q["labels"]for q in data[k]))!=v for k,v in grid.SIZES.items()):
        raise ValueError("missing game")
    return data


def group(rows):
    results={k:grid.metric(rows,k)for k in m.ARMS}
    dist=grid.distributions(rows,m.ARMS)
    comparisons=[grid.paired(rows,"wide",k,results,dist)for k in m.ARMS if k!="wide"]
    gates={k:{field:sum(q["gates"][k][field]for q in rows) for field in rows[0]["gates"][k]}
           for k in scoring.GROUPS}
    return dict(methods=results,pairs=comparisons,gates=gates)


def collect(clock):
    data=groups()
    out={}
    for name,rows in data.items():
        q=group(rows)
        app=clock["groups"][name]
        recalculated=q["methods"]["wide"]
        reference=app["methods"]["wide"]
        if any(recalculated[k]!=v for k,v in reference.items()if k not in ("diagnostic","contacts")):
            raise ValueError("changed 10Hz result")
        if sum(recalculated["diagnostic"].values())!=reference["diagnostic"]["owners"]:
            raise ValueError("owner sum")
        delta,= [p for p in app["pairs"]if (p["left"],p["right"])==("wide","first")]
        if (q["gates"]["first"]["n"],q["gates"]["shared"]["n"])!=(delta["rightOnly"],delta["both"]):
            raise ValueError("not the same marginal cases")
        if app["ends"]and (q["gates"]["held"]["n"]!=delta["gained"][4]or q["gates"]["held"]["accepted"]):
            raise ValueError("different missed contacts")
        out[name]=q
    return out


def methods_csv():
    for name,rows in groups().items():
        for q in rows:
            for k,d in q["methods"].items():
                r=grid.metric([q],k)
                result=dict(key=q["key"],arm=name,method=k,**d["score"],**r["diagnostic"],
                            tight=d["tight"],loose=d["loose"],median_ms=r["delay"]["median"],
                            p90_ms=r["delay"]["p90"],hit_median_ms=r["hitDelay"]["median"])
                for kind,x in r.get("sequences",{}).items():
                    result.update({kind+"_"+field:value for field,value in x.items()})
                yield result


def reasons_csv():
    for name,rows in groups().items():
        for q in rows:
            for kind,d in q["gates"].items():
                if kind=="held" and not q["ends"]:
                    continue
                yield dict(key=q["key"],arm=name,group=kind,**d)


if __name__=="__main__":
    s=collect(grid.collect())
    for key,c in s.items():
        print(key,c["gates"]["first"]["n"],c["gates"]["first"]["onlySmooth"],
              *(q["score"]["tp"]for q in c["methods"].values()),flush=True)
    print("csv",sum(1 for r in methods_csv()),sum(1 for r in reasons_csv()),flush=True)

