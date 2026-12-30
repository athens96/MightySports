"""Joint per-frame records for identical camera frames. Never pool held-out splits."""
from itertools import combinations
from common import OUT,HERE,CACHE,load,save,guard,summarize
import aerial_train as train
import aerial_samples as features
import aerial_frames as frames
import aerial_cells as cells
import aerial_reference as reference
import score_cells as base
import score_training as fit

TAG = "aerial-common"
NAMES = (*base.NAMES,*fit.METHODS)
IMPORTANT = (("app","whole"),("whole","cells"),("cells","static"),("cells","motion"),("static","motion"))
COUNTERS = ("samples","within12","allBalls","any","unmarked","candidates")
STAGES = ("player","half","ball")


def validate(s):
    if not (s["player"]["ref"]==s["half"]["ref"] and s["player"]["pred"]==s["half"]["pred"]
            and s["ball"]["tp"]<=s["any"]<=min(s["ball"]["ref"],s["ball"]["pred"])
            and s["ball"]["pred"]+s["unmarked"]==s["allBalls"]<=s["samples"]
            and s["allBalls"]<=s["candidates"]):
        raise ValueError("inconsistent scores")


def pack_one(meta,rev):
    key=meta["seq"]
    primary=load(OUT/base.TAG/(key+".json"))
    secondary=load(OUT/fit.TAG/(key+".json"))
    raw=load(cells.destination(meta))
    cells.check(raw,meta,rev)
    alt=load(CACHE/train.TAG/"predictions"/(key+".json"))
    if alt["key"]!=key or alt["version"]!=train.signature():
        raise ValueError("wrong predictions")
    std=base.app_at(meta)
    measurements=[]
    for i,r,s in zip(std,raw["frames"],alt["frames"],strict=True):
        if not i==r["i"]==s["i"]:
            raise ValueError("unpaired clocks")
        measurements.append(dict(i=int(i),app=std[i],**{k:r[k] for k in cells.MODES},
                                 **{k:s[k] for k in fit.METHODS}))
    boxes,times=reference.matrices(meta)
    q,rows=fit.evaluate(meta,boxes,measurements,NAMES)
    for v in (primary,secondary):
        if any(v[k]!=q[k]for k in ("key","camera","split")):
            raise ValueError("wrong input")
        for group in ("scores","pairs"):
            if any(q[group][k]!=a for k,a in v[group].items()):
                raise ValueError("scoring disagreement")
    for a in q["scores"].values():
        validate(a)
    # Store matched sets in local scratch only. Public tables show counts.
    q["moments"]=[dict(**r,pts=int(times[r["i"]])) for r in rows]
    return q


def run():
    guard(TAG,[HERE/k for k in ("cell_pack.py","score_cells.py","score_training.py","aerial_frames.py",
                                 "aerial_train.py","aerial_cells.py","cell_metrics.py","CAMERA_TRAIN.md","AERIAL_CELLS.md")])
    rev=cells.signature()
    fit.signature()
    features.version()
    for meta in frames.source_list():
        q=pack_one(meta,rev)
        save(OUT/TAG/(q["key"]+".json"),q)
        print(q["key"],[q["scores"][k]["player"]["tp"]for k in NAMES],flush=True)


def combine(records):
    totals={}
    for k in NAMES:
        group=[r["scores"][k]for r in records]
        s={name:sum(q[name]for q in group)for name in COUNTERS}
        s.update({section:summarize([q[section]for q in group])for section in STAGES})
        validate(s)
        totals[k]=s
    for stage in STAGES:
        if len({s[stage]["ref"]for s in totals.values()})!=1:
            raise ValueError("different reference sets")
    pairs=[]
    for a,b in IMPORTANT:
        values=[r["pairs"][a+"_"+b] for r in records]
        deltas=[r["scores"][b]["player"]["tp"]-r["scores"][a]["player"]["tp"]for r in records]
        p=dict(first=a,second=b,more=sum(i>0 for i in deltas),fewer=sum(i<0 for i in deltas),tied=deltas.count(0))
        for field,axis in zip(("ids","halfIds","ball"),STAGES,strict=True):
            counts={k:sum(s[field][k]for s in values)for k in ("both","first","second")}
            if (counts["first"]+counts["both"]!=totals[a][axis]["tp"] or
                counts["second"]+counts["both"]!=totals[b][axis]["tp"]):
                raise ValueError("wrong pairing")
            p[axis]=counts
        pairs.append(p)
    return dict(clips=len(records),scores=totals,pairs=pairs)


def all_rows():
    for f in sorted((OUT/TAG).glob("*.json")):
        yield load(f)


def collect():
    rows=list(all_rows())
    if {q["key"] for q in rows}!={r["seq"]for r in frames.source_list()}or len(rows)!=38:
        raise ValueError("missing evaluation files")
    fits={}
    for cam in train.VIEWS:
        v=fit.training_info(cam,train.signature(),features.version())
        fits[cam]={k:v[k] for k in ("positive","negative","held")}
        fits[cam]["models"]={k:x["metrics"]for k,x in v["models"].items()}
    groups={}
    for split in frames.SPLITS:
        part=[q for q in rows if q["split"]==split]
        if len(part)!=19:
            raise ValueError("unpaired splits")
        groups[split]={cam:combine([q for q in part if q["camera"]==cam])for cam in train.VIEWS}
    clips=[{k:q[k]for k in ("key","split","camera","scores")}for q in rows]
    return dict(fits=fits,groups=groups,clips=clips)


def csv_rows(data):
    for q in data["clips"]:
        for k,s in q["scores"].items():
            record=dict(seq=q["key"],camera=q["camera"],split=q["split"],condition=k)
            record.update({field:s[field]for field in COUNTERS})
            for label in STAGES:
                record.update({label+"_"+axis:value for axis,value in s[label].items()})
            yield record


def frame_rows():
    for q in all_rows():
        for k,m in enumerate(q["moments"]):
            record=dict(seq=q["key"],camera=q["camera"],split=q["split"],sample_s=k+.5,
                        frame0=m["i"],pts_us=m["pts"],player_ref=m["app"]["player"]["ref"],
                        ball_ref=m["app"]["reference"])
            for name in NAMES:
                r=m[name]
                cols=dict(n=r["player"]["pred"],tp=r["player"]["tp"],center=r["half"]["tp"])
                if name in base.NAMES:
                    cols.update(ball=r["ball"],proposals=r["candidates"],top=r["first"],
                                near=r["near"],any=r["any"])
                record.update({name+"_"+s:v for s,v in cols.items()})
            for a,b in IMPORTANT:
                x,y=(set(m[probe]["ids"])for probe in (a,b))
                record[a+"_"+b+"_both"]=len(x&y)
            yield record


if __name__=="__main__":
    run()
    for split,g in collect()["groups"].items():
        for cam,group in g.items():
            for name,v in group["scores"].items():
                print(split,cam,name,v["player"],v["half"]["tp"],v["ball"]["tp"],v["any"],flush=True)

