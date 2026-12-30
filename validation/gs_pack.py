"""Report denominators, full-clip counts and same-image comparisons as separate tables."""
from __future__ import annotations
from collections import Counter
import ijson

import numpy as np

from common import OUT,file_hash,load,rates
import gs_control as control
import gs_source as source
import gs_reference as ref
import gs_quality as quality
import gs_seconds as sec
import gs_score as score
import gs_run as app
import gs_shots as actions
import gs_readings as numbers

N=sum(source.SPLITS.values())


def total(rows):
    result=Counter()
    for r in rows:
        if r is not None:
            result.update(r)
    return dict(result)


def distances(data):
    v=np.asarray(data,float)
    if not len(v):
        return dict(n=0,median=None,p90=None)
    if not np.isfinite(v).all():
        raise ValueError("invalid distance")
    a,b=np.quantile(v,[.5,.9])
    return dict(n=len(v),median=round(float(a),5),p90=round(float(b),5))


def availability(listing):
    output={}
    for mode in app.MODES:
        rows=[r["control"][mode]for r in listing]
        output[mode]=total({k:v for k,v in x.items()if k!="through"}for x in rows)
        output[mode]["through"]={s:total(x["through"][s]for x in rows)for s in ("1","2")}
    return output


def summary(rows):
    matched=[v["correspondence"]for v in rows if v.get("correspondence")]
    r=total(matched)
    return dict(games=sorted(set(x["game"]for x in rows),key=int),clips=len(rows),
                native=total(x["counts"]for x in rows),control=availability(rows),pair=r,
                repeat=sum(x["repeat"]for x in rows),raw=distances([v for x in rows for v in x["deltas"]]))


def candidates(rows):
    items=[r["shot"]for r in rows]
    all_shots=[r for r in items if r["kind"]in ("on","off")]
    output=dict(outputs=sum(q["output"]for q in items))
    for kind in ("on","off","both","line"):
        clips=all_shots if kind=="both" else [q for q in items if q["kind"]==kind]
        front=dict(n=len(clips),withOutput=sum(q["output"]>0 for q in clips),
                   linked=sum(q["inWindow"]>0 for q in clips),several=sum(q["inWindow"]>1 for q in clips),
                   seen3=sum(q["ball"]["streak"]>=3 for q in clips),
                   matched3=sum(q["ball"]["streak"]>=3 and q["inWindow"]>0 for q in clips))
        if kind!="line":
            front.update(windows={str(lim):sum(q["counts"][str(lim)]>0 for q in clips) for lim in actions.WINDOWS},
                         known=sum(q["inTime"]for q in clips),naive=sum(abs(q["clockControl"])<=.5 for q in clips))
        output[kind]=front
    return output


def shirt_summary(rows):
    if not all("numbers"in r for r in rows):
        return None
    entries=[r["numbers"] for r in rows]
    d=total({k:n for k,n in q.items()if k not in ("single","hint")}for q in entries)
    return dict(**d,single=total(q["single"] for q in entries),hint=total(q["hint"] for q in entries))


def mode_summary(rows):
    c=total(r["counts"] for r in rows)
    score.check(c)
    errors=np.asarray([v for x in rows for v in x["errors"]],float).reshape(-1,3)
    ground=distances(errors[:,0])
    if ground["n"]!=c["xy"]:
        raise ValueError("wrong distance count")
    for i,name in ((1,"x"),(2,"y")):
        ground[name]=round(float(errors[:,i].mean()),4)if len(errors)else None
    result=dict(counts=c,player=rates(c["linked"],c["estimates"],c["actors"]),
        id=rates(c["ident"],c["estimates"],c["actors"]),keeper=rates(c["keeper"],c["keeperPred"],c["keeperRef"]),
        ball=rates(c["ballHit"],c["ballGiven"],c["ball"]),ground=ground)
    if "windows" in rows[0]:
        motion={}
        for s in ("1","2"):
            spans=[r["motion"][s] for r in rows]
            count=total(q["counts"] for q in spans)
            length=distances([x for q in spans for x in q["motion"]])
            if count["mapped"]!=length["n"]:
                raise ValueError("wrong interval count")
            motion[s]=dict(count,delta=length)
        result.update(windows={str(s):total(r["windows"][str(s)] for r in rows)for s in score.SPAN},
                      state=total(r["state"]for r in rows),events=total(r["events"]for r in rows),
                      motion=motion,shirts=shirt_summary(rows),shots=candidates(rows))
    return result


def group(rows,modes,paired):
    item=summary(rows)
    item["modes"]={m:mode_summary([r["modes"][m] for r in rows]) for m in modes}
    if paired:
        item["common"]={m:mode_summary([r["same"]["summary"][m]for r in rows]) for m in modes}
        item["pairs"]={metric:total(r["same"]["pairs"][metric] for r in rows)for metric in score.PAIRED}
    return item


def check_bounds(row,baseline):
    q=row["counts"]
    for key in ("actors","samples","pitch","ball"):
        if q[key]!=baseline[key]:
            raise ValueError("population changed "+key)
    for key in score.FORM:
        if q[key+"Ref"]!=baseline[key]:
            raise ValueError("frame availability changed "+key)
    for t,w in baseline["through"].items():
        if any(row["motion"][t]["counts"][k]!=n for k,n in w.items()):
            raise ValueError("continuous population changed")


def anchor(k):
    with ref.path(k).open("rb") as f:
        meta=next(ijson.items(f, "meta", use_float=True))
    if meta["name"]!=k:
        raise ValueError("anchor clip mismatch")
    return actions.label(dict(meta=meta))


def records(modes,shirts,paired):
    d=load(OUT/(quality.TAG+".json"))
    if d["rev"]!=quality.version() or len(d["clips"])!=N:
        raise ValueError("reference set changed")
    cr=control.revision()
    if modes:
        vr,tr=score.revision(),sec.revision()
    labels={m:actions.data(m,actions.revision())for m in modes}
    readout={m:numbers.read(m,numbers.revision())for m in shirts}
    for k,item in d["clips"].items():
        split=item["split"]
        base=load(OUT/control.TAG/(k+".json"))
        if base["signature"]!=dict(rev=cr,ref=file_hash(ref.path(k)),clip=k,subset=split):
            raise ValueError("different self check")
        item.update(key=k,control=base["reference"],label=anchor(k),modes={})
        for mode in modes:
            v=score.read(k,split,mode,vr)
            ticks=sec.read(k,split,mode,tr)
            shot=labels[mode][k]
            if any(shot[t]!=value for t,value in item["label"].items()):
                raise ValueError("action changed")
            v.update(**ticks,shot={a:b for a,b in shot.items()if a!="inputs"})
            if mode in shirts:
                row=readout[mode][k]["data"]
                if (row["tracks"]!=item["counts"]["athleteTracks"] or row["numbers"]!=item["counts"]["jerseyTracks"]
                        or row["samples"]!=v["counts"]["samples"]):
                    raise ValueError("wrong shirt denominator")
                v["numbers"]=row
            check_bounds(v,item["control"][mode])
            item["modes"][mode]=v
        if paired:
            item["same"]=score.read(k,split,"paired",vr)
            if item["same"]["n"]!=90:
                raise ValueError("common frames")
    return d


def small(row):
    counts=row["counts"]
    item=dict(key=row["key"],split=row["split"],game=row["game"],half=row["half"],repeat=row["repeat"],
              **{k:v for k,v in row["label"].items() if k!="game"},
              counts=counts,raw=distances(row["deltas"]),control=row["control"],
              pair=row["correspondence"],modes={})
    for mode,result in row["modes"].items():
        view=mode_summary([result])
        view.pop("shots")
        view.update(shot={k:v for k,v in result["shot"].items() if k not in ("split",*row["label"].keys())},
                    bins=result["bins"],left=result["left"],agreement=result["agreement"])
        item["modes"][mode]=view
    if "same"in row:
        item["pairs"]=row["same"]["pairs"]
        item["common"]={k:mode_summary([v])for k,v in row["same"]["summary"].items()}
    return item


def collect(modes=(),shirts=(),paired=False):
    if paired and set(modes)!=set(app.MODES) or not set(shirts)<=set(modes):
        raise ValueError("partial analysis")
    d=records(modes,shirts,paired)
    rows=list(d["clips"].values())
    groups={}
    for key in ("all","test","valid","train"):
        found=[r for r in rows if key=="all" or r["split"]==key]
        groups[key]=group(found,modes,paired)
    for game in groups["all"]["games"]:
        groups["g"+game]=group([r for r in rows if r["game"]==game],modes,paired)
    if (groups["all"]["native"]!=d["totals"] or len(groups["all"]["games"])!=9 or
            sum(g["clips"] for k,g in groups.items()if k.startswith("g"))!=N):
        raise ValueError("different group totals")
    return dict(clips=[small(r)for r in rows],groups=groups,fields=list(sec.FIELDS),differ=d["differ"],
                overlap=d["duplicates"],modes=list(modes),numbers=list(shirts),paired=paired)


def key_fields(row):
    return {k:row[k]for k in ("key","split","game","half","action","shown","anchor")}


def flat(fields,stem=""):
    out={}
    for k,x in fields.items():
        label=f"{stem}_{k}" if stem else k
        if isinstance(x,dict):
            out.update(flat(x,label))
        elif isinstance(x,(int,float,str,bool))or x is None:
            out[label]=x
        else:
            raise ValueError("non-scalar field "+label)
    return out


def reference_rows(data):
    for v in data["clips"]:
        yield dict(**key_fields(v),**v["counts"],repeat=v["repeat"],**flat(v["raw"],"raw"),
                   **flat(v["pair"] or {},"tracking"),**flat(v["control"],"eligible"))


def mode_rows(data):
    use=("counts","player","id","keeper","ball","ground","windows","motion","state","events")
    for v in data["clips"]:
        for mode,x in v["modes"].items():
            yield dict(**key_fields(v),mode=mode,hz=app.MODES[mode],left=x["left"],normal=x["agreement"][0],
                       reverse=x["agreement"][1],**flat({k:x[k]for k in use}))


def steps_rows(data):
    for v in data["clips"]:
        for mode,x in v["modes"].items():
            for i,row in enumerate(x["bins"]):
                yield dict(key=v["key"],split=v["split"],game=v["game"],mode=mode,second=i,
                           **dict(zip(data["fields"],row,strict=True)))


def pair_rows(data):
    for v in data["clips"]:
        for k,q in v["pairs"].items():
            yield dict(key=v["key"],split=v["split"],game=v["game"],condition=k,both=q["both"],
                       standardOnly=q["first"],detailOnly=q["second"],neither=q["neither"])


def shot_rows(data):
    for v in data["clips"]:
        for mode,x in v["modes"].items():
            shot=x["shot"]
            # "other" actions have a count of outgoing candidates but no unlabelled negative decisions.
            yield dict(**key_fields(v),mode=mode,criterion=v["kind"],**flat(shot))


def number_rows(data):
    for v in data["clips"]:
        for mode,x in v["modes"].items():
            if x["shirts"] is not None:
                yield dict(key=v["key"],split=v["split"],game=v["game"],mode=mode,**flat(x["shirts"]))


def csv_files(d):
    items={"ground-labels.csv":reference_rows(d)}
    if d["modes"]:
        items.update({"ground-clips.csv":mode_rows(d),"ground-seconds.csv":steps_rows(d),"ground-shots.csv":shot_rows(d)})
    if d["paired"]:
        items["ground-common.csv"]=pair_rows(d)
    if d["numbers"]:
        items["ground-shirts.csv"]=number_rows(d)
    return items


if __name__=="__main__":
    data=collect(list(app.MODES),list(app.MODES),True)
    for name,gen in csv_files(data).items():
        print(name,sum(1 for _ in gen))

