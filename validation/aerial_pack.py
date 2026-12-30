"""Assemble drone / wide-view application scores and separate sensor checks."""
from __future__ import annotations

from collections import Counter

from common import OUT,load,rates,summarize
import aerial_reference as reference
import aerial_sensor as sensor
import score_aerial as scored

COUNTS=("frames","samples","play","mapped","withAny","owner","anyBall","actions","unmarked","tail")
RATES=("player","center","identity","ball","within12")
SPATIAL=("distance","displacement","width","length","center")
PARTS=("extra","consistent","tail","train","val","test","all")
SPLIT_IDS={"train":88,"test":19,"val":19}


def aggregate(items):
    vals={k:sum(q[k]for q in items)for k in COUNTS}
    document=dict(**vals,clips=len(items),**{k:summarize([z[k]for z in items])for k in RATES})
    assert vals["anyBall"]==document["ball"]["pred"]+vals["unmarked"]
    document["detectedBall"]=rates(document["ball"]["tp"],vals["anyBall"],document["ball"]["ref"])
    windows={}
    for h in ("0.5","1","2","5"):
        windows[h]={field:sum(z["windows"][h][field]for z in items)for field in
                    ("eligible","both","same","continuous","allHit")}
    document.update(windows=windows,delivered={k:sum(z["delivered"][k]for z in items)for k in
                                            ("ids","changes","known","unknown")})
    return document


def sections(records):
    new=[r for r in records if r["split"]!="test"]
    splits={k:[z for z in records if z["split"]==k]for k in SPLIT_IDS}
    return dict(extra=new,consistent=[z for z in new if not z["tail"]],tail=[z for z in new if z["tail"]],
                all=records,**splits)


def collect():
    meta=[load(f)for f in sorted((OUT/reference.TAG).glob("*.json"))]
    seen=[load(OUT/scored.TAG/(q["seq"]+".json"))for q in meta]
    assert len(seen)==126 and Counter(r["split"]for r in seen)==SPLIT_IDS
    for m,q in zip(meta,seen,strict=True):
        assert m["seq"]==q["key"] and m["n"]==q["frames"] and m["held"]==q["tail"]
        assert all(len(v)==q["samples"]for v in q["profile"].values())
        assert q["profile"]["ball"].count('H')==q["ball"]["tp"]
    refs={k:sum(m[k]for m in meta)for k in ("n","annotations","players","balls","held","converted","unconverted","extra")}
    assert refs["n"]==103500 and refs["converted"]==2378365
    result={}
    for name,subset in sections(seen).items():
        q=aggregate(subset)
        by={k:[z for z in subset if z["camera"]==k]for k in sensor.TYPES}
        q["views"]={k:aggregate(group)for k,group in by.items()if group}
        result[name]=q
    assert result["test"]["player"]["tp"]==99 and result["test"]["ball"]["ref"]==3396
    assert result["extra"]["clips"]==107 and result["tail"]["clips"]==6
    return dict(annotations=refs,cases=result,clips=[{k:r[k]for k in
                ("key","split","camera","profile","tail","samples","frames","player","ball","mapped","play","start")}for r in seen])


def camera_rows():
    for path in sorted((OUT/scored.TAG).glob("*.json")):
        q=load(path)
        ref=load(OUT/reference.TAG/path.name)
        row={k:q[k]for k in ("key","camera","split","start",*COUNTS)}
        row.update({k:ref[k]for k in ("fps","height","width","annotations","players","balls","converted","delta","frameError")})
        for name in (*RATES,"delivered"):
            row.update({f"{name}_{k}":v for k,v in q[name].items()})
        for h,s in q["windows"].items():
            row.update({f"duration_{h}s_{k}":v for k,v in s.items()})
        yield row


def spatial():
    data={k:load(OUT/sensor.TAG/(k+".json"))for k in sensor.TYPES}
    assert data["top_view"]["sensor"]==data["wide_view"]["sensor"]
    return data


def sensor_metrics(r):
    vals={k:r[k]for k in ("records","within2","within5","moves","direction")}
    for k in (*SPATIAL,"pairs"):
        vals.update({f"{k}_{j}":v for j,v in r[k].items()})
    return vals


def sensor_rows(data):
    for key,q in data.items():
        fit=q["calibration"]
        for mode in ("full","common"):
            for label,rec in q[mode].items():
                row=dict(camera=key,subset=mode,method=label,start=q["start"],end=q["end"])
                if label in ("fixed","future"):
                    row.update(clock=fit["method"],lag_s=fit["lag"],offset_m=fit["norm"])
                yield dict(**row,**sensor_metrics(rec))


def sensor_time(data):
    for key,q in data.items():
        for mode,timeline in q["timeline"].items():
            for w in timeline:
                yield dict(camera=key,method=mode,start=w["start"],end=w["end"],**sensor_metrics(w))

