"""Tennis ball at annotated racket, plus adjacent labelled intervals.

COCO and CSV come from the same release. Check their geometry against each
other. Neither boxes nor labels are fed to the archived vision pipeline.
Only a visible reference can define distance to a racket. A 2-D overlap
does not imply a stroke. Interior pictures without a label support an
availability check, not a correctness judgment.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import math
from pathlib import Path
import re

import numpy as np

from common import CACHE, OUT, RAW, file_hash, load, rates, ratio, save, summarize
from fetch import is_valid
from racket_info import metadata
from tennis import TAG as AUTO
from tools.racket_audit import labels

TAG = "racket-context"
PARTITIONS = ("train","val","test")
BINS = ("inside","near","middle","far","unmarked")
STEPS = tuple(range(-2,3))
PAIR_KEYS = ("adjacent","visible","both","either","neither","withGap","continuous",
             "run2","interior","blank","longest")
SEGMENTS = ("slow","medium","fast")


def separation(box,x,y):
    a,b,w,h=box
    if min(w,h)<=0 or not all(math.isfinite(n) for n in (*box,x,y)):
        raise ValueError("racket geometry")
    return math.hypot(max(a-x,0,x-a-w),max(b-y,0,y-b-h))


def category(boxes,x,y):
    if not boxes:
        return "unmarked"
    d=min(separation(r,x,y) for r in boxes)
    return "inside" if d==0 else "near" if d<=24 else "middle" if d<=96 else "far"


def reference():
    meta=metadata()
    groups={}
    inputs=load(OUT/"racket-frames-inputs.json")
    for split in PARTITIONS:
        name="racket-frames/"+split+"_coco.json"
        path=RAW/name
        source=inputs[name]
        if not is_valid(path,source["size"],source["digest"]):
            raise ValueError("annotation changed")
        doc=load(path)
        if doc["categories"]!=[{"id":1,"name":"ball"},{"id":2,"name":"tennis_racket"}]:
            raise ValueError("unexpected sports")
        images={}
        for row in doc["images"]:
            name=re.fullmatch(r"match([1-9]\d*)/frame/000/(\d+)\.jpg",row["file_name"])
            if (not name or row["id"] in images or (row["width"],row["height"])!=(1920,1080)):
                raise ValueError("image metadata")
            mid,frame=map(int,name.groups())
            images[row["id"]]=(mid,frame)
            if mid not in meta:
                continue
            if meta[mid]["split"]!=split or frame in groups.setdefault(mid,{}):
                raise ValueError("unexpected split")
            groups[mid][frame]=dict(boxes=[],balls=[])
        ids=set()
        for row in doc["annotations"]:
            if row["id"] in ids or row["iscrowd"]!=0 or row["category_id"]not in (1,2):
                raise ValueError("annotation identity")
            ids.add(row["id"])
            i,j=images[row["image_id"]]
            if i not in meta:
                continue
            a,b,w,h=row["bbox"]
            if row["category_id"]==1:
                if w!=15 or h!=15:
                    raise ValueError("expected the same source ball box definition")
                groups[i][j]["balls"].append((a+w/2,b+h/2))
            else:
                if row["num_keypoints"] != 5 or len(row["keypoints"])!=15 or min(w,h)<=0:
                    raise ValueError("invalid racket")
                groups[i][j]["boxes"].append(row["bbox"])
    if set(groups)!=set(meta):
        raise ValueError("source clips changed")
    for i, rows in groups.items():
        table=labels(RAW/"rack"/f"{i:04}.csv")
        if rows.keys()!=table.keys():
            raise ValueError("unequal annotation times")
        for n,(v,x,y) in table.items():
            if rows[n]["balls"]!=[(x,y)] or v not in (0,1):
                raise ValueError("COCO and CSV disagree")
            rows[n].update(v=bool(v),x=x,y=y)
    return meta,groups


def position(f):
    b=f.get("ball")
    if b is not None:
        return b["u"]*1920,b["v"]*1080
    return None


def aligned(q,point):
    return point is not None and q["v"] and math.dist(point,(q["x"],q["y"]))<=12


def run_length(seq):
    length=best=0
    for flag in seq:
        length=length+1 if flag else 0
        best=max(best,length)
    return best


def intervals(truth,pred,fps):
    result=Counter(dict.fromkeys(PAIR_KEYS,0))
    segments={k:Counter(n=0,both=0,continuous=0,withGap=0) for k in SEGMENTS}
    labels=sorted(truth)
    for a,b in zip(labels,labels[1:]):
        result["adjacent"]+=1
        left,right=truth[a],truth[b]
        if not (left["v"] and right["v"]):
            continue
        result["visible"]+=1
        distance=math.dist((left["x"],left["y"]),(right["x"],right["y"]))
        motion=distance*fps/(b-a)
        s=segments["slow" if motion<250 else "medium" if motion<750 else "fast"]
        s["n"]+=1
        good=aligned(left,pred[a])+aligned(right,pred[b])
        if good < 2:
            result["either" if good==1 else "neither"]+=1
            continue
        result["both"]+=1
        s["both"]+=1
        holes=[p is None for p in pred[a+1:b]]
        longest=run_length(holes)
        state="withGap" if longest else "continuous"
        result[state]+=1
        s[state]+=1
        result["run2"]+=int(longest>=2)
        result["longest"]=max(result["longest"],longest)
        result["interior"]+=len(holes)
        result["blank"]+=sum(holes)
    if (result["visible"]!=sum(result[k] for k in ("both","either","neither"))
            or result["continuous"]+result["withGap"]!=result["both"]):
        raise ValueError("interval counts")
    return dict(counts=dict(result), speed={k:dict(v) for k,v in segments.items()})


def group(rows):
    n=sum(q["v"] for q in rows)
    p=sum(q["call"] for q in rows)
    hits=sum(q["match"] for q in rows)
    return rates(hits,p,n)


def assess(i,meta,truth):
    cache=load(CACHE/AUTO/(str(i)+".json"))
    score=load(OUT/AUTO/(str(i)+".json"))
    f=cache["stream"]
    fps=cache["fps"]
    if (cache["id"]!=i or cache["impl"]!=score["impl"] or cache["digest"]!=score["digest"]
            or meta["n"]!=len(f) or abs(fps-meta["fps"])>.001
            or score["annotationHash"]!=file_hash(RAW/"rack"/f"{i:04}.csv")
            or any(round(row["t"]*fps)!=j for j,row in enumerate(f))):
        raise ValueError("unaligned stream")
    pred=[position(row) for row in f]
    matches={x["n"]:x for x in score["tests"]}
    if len(matches)!=len(truth) or set(matches)!=set(truth):
        raise ValueError("not all labelled frames were scored")
    tests=[]
    cross={str(s):Counter(n=0,output=0,visible=0,hits=0) for s in STEPS}
    extra=Counter(rackets=0,withBox=0,hidden=0,hiddenWithBox=0,hiddenOnRacket=0,wrongRacket=0,wrongWithBox=0)
    for n,q in truth.items():
        point=pred[n]
        result=matches[n]
        if ((result["match"],result["call"],result["v"])!=(aligned(q,point),point is not None,q["v"]) or not result["used"]):
            raise ValueError("numeric disagreement")
        boxes=q["boxes"]
        extra["rackets"]+=len(boxes)
        extra["withBox"]+=bool(boxes)
        overlap=bool(point and boxes and category(boxes,*point)=="inside")
        if q["v"]:
            if boxes and point and not result["match"]:
                extra["wrongWithBox"]+=1
                extra["wrongRacket"]+=overlap
            name=category(boxes,q["x"],q["y"])
            tests.append(dict(result,group=name))
        else:
            extra["hidden"]+=1
            extra["hiddenWithBox"]+=bool(boxes)
            extra["hiddenOnRacket"]+=overlap
        if 2<=n<len(f)-2:
            for delta in STEPS:
                row=cross[str(delta)]
                p=pred[n+delta]
                row["n"]+=1
                row["visible"]+=q["v"]
                row["output"]+=p is not None
                row["hits"]+=aligned(q,p)
    if len(tests)!=score["ref"] or sum(t["match"]for t in tests)!=score["tp"]:
        raise ValueError("not full sample")
    bins={name:group([q for q in tests if q["group"]==name]) for name in BINS}
    bins["close"]=group([q for q in tests if q["group"] in ("near","inside")])
    bins["away"]=group([q for q in tests if q["group"] in ("middle","far")])
    return dict(id=i,split=meta["split"],fps=fps,extra=extra,labels=len(truth),bins=bins,clock=cross,
                **intervals(truth,pred,fps))



def pooled(rows):
    first=rows[0]
    return {k:sum(q[k] for q in rows) for k in first}


def aggregate(subset):
    gaps=pooled([q["counts"] for q in subset])
    gaps["longest"]=max(q["counts"]["longest"] for q in subset)
    bins={name:summarize([q["bins"][name] for q in subset]) for name in (*BINS,"close","away")}
    for name in bins:
        bins[name]["clips"]=sum(q["bins"][name]["ref"]>0 for q in subset)
    raw={k:pooled([q["clock"][k] for q in subset]) for k in subset[0]["clock"]}
    clock={k:dict(**rates(c["hits"],c["output"],c["visible"]),labels=c["n"]) for k,c in raw.items()}
    if len({(d["labels"],d["ref"]) for d in clock.values()})!=1:
        raise ValueError("unpaired lag check")
    speed={k:pooled([q["speed"][k] for q in subset]) for k in SEGMENTS}
    if sum(c["n"]for c in speed.values())!=gaps["visible"] or sum(c["withGap"]for c in speed.values())!=gaps["withGap"]:
        raise ValueError("incorrect movement strata")
    # Compare close and non-close labelled images within the same clip.
    diffs=[row["bins"]["close"]["recall"]-row["bins"]["away"]["recall"] for row in subset
           if row["bins"]["close"]["ref"] and row["bins"]["away"]["ref"]]
    pair=dict(n=len(diffs),change=None,interval=None,improved=sum(x>0 for x in diffs),worse=sum(x<0 for x in diffs))
    if diffs:
        rng=np.random.default_rng(24882)
        q=rng.choice(np.asarray(diffs),size=(10000,len(diffs)),replace=True).mean(axis=1)
        pair.update(change=round(float(np.mean(diffs)),6),interval=np.quantile(q,[.025,.975]).round(6).tolist())
    return dict(clips=len(subset),labels=sum(d["labels"]for d in subset),extra=pooled([q["extra"]for q in subset]),
                bins=bins,clock=clock,speed=speed,intervals=gaps,pair=pair)


def results():
    meta=metadata()
    rows=[load(OUT/TAG/(str(i)+".json")) for i in sorted(meta)]
    if [(q["id"],q["split"]) for q in rows]!=[(i,meta[i]["split"]) for i in sorted(meta)]:
        raise ValueError("wrong split")
    return rows


def replay(ids):
    traces = []
    for i in sorted(ids):
        doc = load(OUT/AUTO/f"{i}.json")
        stream = load(CACHE/AUTO/f"{i}.json")["stream"]
        marks = {r["n"]:r for r in doc["tests"]}
        # Keep the audit portable. No video or source coordinates in traces.
        cues = []
        for j,frame in enumerate(stream):
            hit = position(frame) is not None
            q = marks.get(j)
            if q is None:
                state = "+" if hit else "-"
            elif q["v"]:
                state = "M" if q["match"] else "E" if hit else "N"
            else:
                state = "H" if hit else "U"
            cues.append(state)
        if (cues.count("M"),cues.count("H"),sum(cues.count(k) for k in "MEN"),
                len(cues))!=(doc["tp"],doc["hiddenCalls"],doc["ref"],doc["frames"]):
            raise ValueError("trace tally")
        traces.append(dict(id=i, fps=doc["fps"], cues="".join(cues)))
    return traces


def collect():
    rows=results()
    total=aggregate(rows)
    q=total["bins"]
    e=total["extra"]
    if (total["labels"],e["rackets"],e["hidden"],q["close"]["ref"],q["away"]["ref"],q["unmarked"]["ref"])!=(
            20044,7687,1361,254,6250,12179):
        raise ValueError("annotation benchmark changed")
    return dict(all=total, traces=replay(d["id"] for d in rows if d["split"]=="test"),
                **{k:aggregate([v for v in rows if v["split"]==k]) for k in PARTITIONS})


def csv_rows():
    for d in results():
        yield dict(clip=d["id"],split=d["split"],fps=d["fps"],labels=d["labels"],**d["counts"],**d["extra"],
           **{k+"_"+s:r[s]for k,r in d["bins"].items() for s in ("tp","pred","ref")},
           **{"delta"+str(j)+"_"+s:r[s] for j,r in d["clock"].items() for s in ("n","visible","hits","output")},
           **{k+"_"+s:v for k,r in d["speed"].items() for s,v in r.items()})


def evaluate(partial=False):
    meta,refs=reference()
    runs=[]
    for i,m in sorted(meta.items()):
        if partial and not (OUT/AUTO/(str(i)+".json")).exists():
            continue
        result=assess(i,m,refs[i])
        save(OUT/TAG/(str(i)+".json"),result)
        runs.append(result)
    if not partial:
        collect()
    q=aggregate(runs)
    print("clips",len(runs),q["labels"],q["intervals"])
    for name,g in q["bins"].items():
        print(name,g["tp"],g["ref"],g["recall"],g["clips"])
    print("pairs",q["pair"])
    print("clock",[(k,r["tp"],r["ref"])for k,r in q["clock"].items()])


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--partial", action="store_true")
    evaluate(cli.parse_args().partial)

