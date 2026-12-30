"""Summaries of ball and team measurements by camera and period. No reference trajectories."""
from __future__ import annotations
from collections import Counter

import numpy as np

from common import load,OUT,ratio
import remote_compute as runner
import remote_read as src
import score_remote as s

TAG=s.TAG
NAMES=("box","point","zone","turn")
PARTS={"top_view":("test","val","hold","tune"),"wide_view":("test","val","early","late","tune")}
SIZES={"top_view":dict(test=9,val=9,tune=3,hold=33),"wide_view":dict(test=10,val=10,tune=3,early=21,late=16)}


def all_clips():
    for p in sorted((OUT/TAG).glob("*.json")):
        d=load(p)
        if p.stem!=d["key"] or d["part"]not in PARTS[d["camera"]]or d["count"]!=180:
            raise ValueError("wrong input")
        yield d


def statuses(a):
    return dict((k,q["data"])for k,q in metrics(a))


def metrics(a):
    for k in NAMES:
        yield k,a[k]
    for k,v in a["sides"].items():
        for t in ("near","pressure"):
            yield k+"_"+t,v[t]


def combine(entries):
    data="".join(a["data"]for a in entries)
    expected=s.coded(data)
    del expected["data"]
    for k in ("tp","fp","fn","pred","ref","scope","extra","different"):
        if expected[k]!=sum(r[k] for r in entries):
            raise ValueError("joint table mismatch")
    return expected


def combine_method(entries):
    r={k:combine([a[k]for a in entries])for k in NAMES}
    r["sides"]={key:dict(**{t:combine([a["sides"][key][t]for a in entries])for t in ("near","pressure")},
                      available=sum(q["sides"][key]["covered"] for q in entries))for key in s.SITUATIONS}
    r.update({k:sum(a[k]for a in entries) for k in ("shown","top","outside")})
    errors=[v for q in entries for v in q["residual"]]
    if len(errors)!=r["point"]["pred"] or r["shown"]!=r["box"]["pred"]+r["outside"]:
        raise ValueError("geometry mismatch")
    r["median"]=round(float(np.median(errors)),5) if errors else None
    r["delayMax"]=max(max(a["delays"])for a in entries)/1e6
    r["delayMean"]=round(float(np.mean([v for a in entries for v in a["delays"]]))/1e6,6)
    return r


def compare(clips,a,b):
    def outcomes(q):
        v=q["values"]
        return v[a]["sides"]["both"]["near"]["data"],v[b]["sides"]["both"]["near"]["data"]
    count=Counter()
    diff=[]
    for q in clips:
        x,y=outcomes(q)
        for i,j in zip(x,y,strict=True):
            if (i in "TFM")!=(j in "TFM"):
                raise ValueError("mismatched selection")
            if i in "TFM":
                count[i=="T",j=="T"]+=1
        diff.append(y.count("T")-x.count("T"))
    return dict(a=a,b=b,first=count[True,False],second=count[False,True],
                both=count[True,True],neither=count[False,False],
                better=sum(v>0 for v in diff),worse=sum(v<0 for v in diff),equal=diff.count(0))


def source_sample(row,meta,stamp):
    record=src.read(meta,stamp)
    methods={}
    for k,v in row["values"].items():
        methods[k]=dict(ball=v["auto"],codes={name:v["sides"]["both"][name]["data"]for name in ("near","pressure")},
                        zone=v["zone"]["data"],box=v["box"]["data"],point=v["point"]["data"],delay=v["delays"])
    people=[[[i,team,round(x,2),round(y,2),int(pred)]for i,team,x,y,pred in q["forecast"]] for q in record]
    return dict(key=row["key"],people=people,methods=methods,clock=[q["pts"]for q in record])


def collect(partial=False):
    rows=list(all_clips())
    tables={}
    metas={m["seq"]:m for m in src.src.run.sources()}
    stamp=src.versions()
    fits=load(runner.CHOICES)
    assert fits["inputs"]==stamp and fits["stamp"]==runner.revision()
    if len({r["key"]for r in rows})!=len(rows):
        raise ValueError("duplicate video")
    for cam,parts in PARTS.items():
        out={}
        for name in parts:
            clips=[r for r in rows if r["camera"]==cam and r["part"]==name]
            if partial and name in ("early","late","hold")and len(clips)!=SIZES[cam][name]:
                continue
            if len(clips)!=SIZES[cam][name] or any(s.section(metas[q["key"]])!=name for q in clips):
                raise ValueError("wrong assignment")
            m={k:combine_method([q["values"][k] for q in clips])for k in s.METHODS}
            pairs=[compare(clips,a,b)for a,b in (("peak","chain"),("chain","joint"),("peak","joint"),("joint","review"))]
            for p in pairs:
                x,y=[m[p[j]]["sides"]["both"]["near"]for j in ("a","b")]
                if x["tp"]!=p["both"]+p["first"]or y["tp"]!=p["both"]+p["second"]:
                    raise ValueError("different team matches")
            if name=="tune":
                for k,r in fits["choices"][cam]["settings"].items():
                    assert all(m[k]["box"][j]==r[j] for j in ("tp","pred","ref","f1"))
            example=source_sample(clips[0],metas[clips[0]["key"]],stamp)
            out[name]=dict(n=len(clips),results=m,pairs=pairs,example=example,
                      **{k:sum(r[k]for r in clips)for k in ("count","ref","inside","full")})
        tables[cam]=dict(parts=out,cuts={k:r["minimum"] for k,r in fits["choices"][cam]["settings"].items()})
    return dict(groups=tables)


def clip_rows():
    for r in all_clips():
        for arm,v in r["values"].items():
            base=dict(clip=r["key"],camera=r["camera"],portion=r["part"],method=arm,
                      samples=r["count"],ball_refs=r["ref"],ball_on_pitch=r["inside"],roster_complete=r["full"],
                      top=v["top"],outside=v["outside"],displayed=v["shown"],
                      max_pts_delay_us=max(v["delays"]),median_m=float(np.median(v["residual"])) if v["residual"]else None)
            for k,rates in metrics(v):
                base.update({k+"_"+key:rates[key] for key in ("tp","pred","ref","scope","extra","different")})
            yield base


def time_rows():
    for r in all_clips():
        cols={k:statuses(v)for k,v in r["values"].items()}
        for i in range(r["count"]):
            item=dict(clip=r["key"],portion=r["part"],sample=i)
            for k,v in cols.items():
                for name in (*NAMES,"both_near","both_pressure"):
                    value=v[name]
                    item[k+"_"+name]=value[i] if i<len(value)else None
            yield item


if __name__=="__main__":
    d=collect()
    print("rows",len(list(clip_rows())),len(list(time_rows())))
    for cam,v in d["groups"].items():
        for part,r in v["parts"].items():
            print(cam,part,r["n"],r["ref"],r["inside"],r["full"],
                  {k:(q["box"]["tp"],q["sides"]["both"]["near"]["tp"]) for k,q in r["results"].items()},flush=True)

