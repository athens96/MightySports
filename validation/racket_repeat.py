"""Follow up the image-screening flags with independent annotation and score checks."""
from __future__ import annotations

import argparse
from itertools import groupby
from math import dist
from pathlib import Path
from statistics import median
import zipfile

import numpy as np

from common import HERE, OUT, RAW, STUDIO, guard, load, save, file_hash, rates
from racket_pack import collect as comparison, require
from racket_pairs import pictures, REPORT as PRIOR
from racket_views import clips, lock, ARCHIVE, paths
import tracknet_labels as tennis
from tools.racket_audit import labels

PRIMARY = (("R241","R378"),("T01-11","T01-12"))
NEIGHBOURS = (("R240","R241"),("T01-10","T01-11"))
SHIFTS = (0,-500,500)
HISTORY = "racket-recheck"
IMPACT = "racket-influence"


def frame_truth(row,z):
    if row["source"] == "tracknet":
        data = tennis.read(z,row)
        visible = {j:(m.xy if m.vc in (1,2) else None)for j,m in enumerate(data)}
        return visible,tennis.events(data)
    key = RAW/"rack"/f"{row['game']:04}.csv"
    values = labels(key)
    require(values and all(0<=i<row["n"]for i in values),"RacketVision coordinates")
    return {i:((x,y) if v else None)for i,(v,x,y) in values.items()},[]


def align(left,right,offset):
    hz = min(left["fps"],right["fps"])
    require(hz in (30.,60.) and offset in SHIFTS,"alignment")
    ticks = np.arange(max(left["n"],right["n"]),dtype=float)/hz
    a = np.floor(ticks*left["fps"] + .5).astype(int)
    b = np.floor((ticks+offset/1000)*right["fps"] + .5).astype(int)
    use = (a>=0)&(b>=0)&(a<left["n"])&(b<right["n"])
    return a[use],b[use],np.floor(ticks[use]+1e-8).astype(int)


def longest(positive):
    return max((sum(1 for _ in rows)for v,rows in groupby(positive)if v),default=0)


def locate(err,match):
    distances = [dist(x,y)for x,y in match if x is not None and y is not None]
    n = len(match)
    visible = len(distances)
    empty = sum(x is None and y is None for x,y in match)
    return dict(frames=len(err),close=int(sum(err<=2)),within=int(sum(err<=8)),
                mean=round(float(err.mean()),6),run=longest(err<=2),
                annotated=n,both=visible,neither=empty,one=n-visible-empty,
                median=round(median(distances),6)if visible else None,
                **{"d"+str(c):sum(v<=c for v in distances) for c in (0,6,12,24)})


def inspect(key,meta,labels_by_id,images):
    a,b = key
    first,second = images[a],images[b]
    box,events = labels_by_id[a]
    other,target = labels_by_id[b]
    role = "candidate" if key in PRIMARY else "neighbour"
    windows = []
    for shift in SHIFTS:
        i,j,s = align(meta[a],meta[b],shift)
        delta = np.abs(first[i].astype(np.int16)-second[j]).mean(axis=(1,2))
        def measure(select):
            pairs = [(box[t],other[u])for t,u in zip(i[select],j[select]) if t in box and u in other]
            return locate(delta[select],pairs)
        for period in [-1,*sorted(map(int,set(s)))]:
            take = np.ones(len(s),bool) if period==-1 else s==period
            windows.append(dict(a=a,b=b,role=role,ms=shift,second=period,**measure(take)))
    stamps = []
    for kind in ("H","B"):
        left = [v.start for v in events if v.kind==kind]
        right = [v.start for v in target if v.kind==kind]
        for k in range(max(len(left),len(right))):
            t = left[k] if k<len(left) else None
            u = right[k] if k<len(right) else None
            stamps.append(dict(a=a,b=b,role=role,kind=kind,order=k+1,left=t,right=u,
                               gap=u-t if t is not None and u is not None else None))
    return windows,stamps


def validate_pairs(data):
    cases = {(a,b,t)for a,b in PRIMARY+NEIGHBOURS for t in SHIFTS}
    grouped = {}
    for row in data["windows"]:
        k = row["a"],row["b"],row["ms"]
        sec = row["second"]
        require(k in cases and sec not in grouped.setdefault(k,{}),"unrecognized alignment")
        grouped[k][sec] = row
        require(0<=row["run"]<=row["close"]<=row["within"]<=row["frames"] and
                row["annotated"]==row["both"]+row["one"]+row["neither"]<=row["frames"] and
                0<=row["d0"]<=row["d6"]<=row["d12"]<=row["d24"]<=row["both"] and
                (row["median"] is not None)==bool(row["both"]),"bad distances")
    require(set(grouped)==cases,"unpaired cases")
    for items in grouped.values():
        total = items[-1]
        for field in ("frames","close","within","annotated","both","neither","one","d0","d6","d12","d24"):
            require(sum(v[field]for i,v in items.items() if i>=0)==total[field],"miscounted "+field)
    require(data["starts"] and all((q["left"] is None or q["right"] is None) and q["gap"] is None or
            q["left"] is not None and q["right"] is not None and q["gap"]==q["right"]-q["left"]
            for q in data["starts"]),"event difference")
    return data


def version():
    return guard(HISTORY,[Path(__file__),HERE/"RACKET_REVIEW.md",HERE/"racket_pack.py",HERE/"racket_pairs.py",
                          HERE/"tracknet_labels.py",STUDIO/"tools/racket_audit.py",PRIOR])


def investigate():
    stamp = version()
    visual = comparison()
    require({(q["a"],q["b"]) for q in visual["flags"]}==set(PRIMARY),"unexpected candidates")
    meta = clips()
    ids = sorted({x for pair in PRIMARY+NEIGHBOURS for x in pair})
    for uid in ids:
        f,p = paths(uid)
        facts = load(p)
        require(facts["store"]==file_hash(f) and facts["locked"]==lock(),"changed image cache")
    images = {k:pictures(k)for k in ids}
    with zipfile.ZipFile(ARCHIVE)as z:
        coords = {i:frame_truth(meta[i],z) for i in ids}
    doc = dict(windows=[],starts=[])
    for pair in PRIMARY+NEIGHBOURS:
        a,b = inspect(pair,meta,coords,images)
        doc["windows"].extend(a)
        doc["starts"].extend(b)
    validate_pairs(doc)
    require(stamp==version(),"changed inspection")
    save(OUT/HISTORY/"verified.json",dict(signature=stamp,data=doc))



def variants(rows,keys):
    require(set(keys)<=rows.keys(),"missing source clips")
    for mask in ((),keys[:1],keys[1:],keys):
        yield " ".join(mask),[q for k,q in rows.items() if k not in mask]


def clip_score():
    from racket_info import metadata
    sources = metadata()
    values = {}
    for p in sorted((OUT/"rv-auto").glob("*.json")):
        frame = load(p)
        uid = frame["id"]
        require(uid in sources and p.stem==str(uid) and frame["frames"]==sources[uid]["n"],"unmatched RV clip")
        values[f"R{uid:03}"] = frame
    require(len(values)==401,"RV sample")
    for skip,rows in variants(values,PRIMARY[0]):
        tp,pred,ref = (sum(r[k]for r in rows) for k in ("tp","pred","ref"))
        yield dict(source="rack",skip=skip,clips=len(rows),mode="auto",task="ball12",**rates(tp,pred,ref))


def broadcast_score():
    from tracknet_score import results
    from tracknet_pack import aggregate_mode
    values = {"T"+r["key"]:r for r in results()}
    require(len(values)==95,"TN sample")
    for skip,rows in variants(values,PRIMARY[1]):
        for model in ("auto","detail"):
            stats = aggregate_mode(rows,model)
            overall = stats["layers"]["all"]
            groups = {"ball8":stats["ball"], "hit":stats["hit"],
                      "side":rates(overall["side"],overall["poseMatched"],overall["pose"])}
            for task,q in groups.items():
                yield dict(source="tracknet",skip=skip,clips=len(rows),mode=model,task=task,
                           **rates(q["tp"],q["pred"],q["ref"]))


def impact():
    stamp = version()
    rows = [*clip_score(),*broadcast_score()]
    require(stamp==version() and len(rows)==28,"same methods")
    save(OUT/IMPACT/"scores.json",dict(signature=stamp,data=rows))


def check_effects(records):
    seen = {}
    for q in records:
        src = q["source"]
        a,b = PRIMARY[0 if src=="rack" else 1]
        cases = ("",a,b,a+" "+b)
        require(src in ("rack","tracknet") and q["skip"] in cases and
                q["clips"]+len(q["skip"].split())==(401 if src=="rack" else 95),"excluded sample")
        index = q["mode"],q["task"]
        require(index==("auto","ball12") if src=="rack" else
                index[0]in ("auto","detail") and index[1]in ("ball8","hit","side"),"score condition")
        group = seen.setdefault(index,{})
        idx = cases.index(q["skip"])
        require(idx not in group,"two scores")
        group[idx] = q
        require(all(q[k]==v for k,v in rates(q["tp"],q["pred"],q["ref"]).items()),"score ratios")
    require(len(seen)==7 and all(set(v)==set(range(4))for v in seen.values()),"incomplete exclusions")
    for d in seen.values():
        for k in ("tp","pred","ref","fp","fn"):
            require(d[0][k]+d[3][k]==d[1][k]+d[2][k] and d[0][k]>=max(d[1][k],d[2][k]) and
                    d[3][k]<=min(d[1][k],d[2][k]),"omission totals")
    return records


def collect(complete=True):
    data = load(OUT/HISTORY/"verified.json")
    require(data["signature"]==version(),"stale matches")
    report = validate_pairs(data["data"])
    if complete:
        changes = load(OUT/IMPACT/"scores.json")
        require(changes["signature"]==data["signature"],"paired reports")
        report["changes"] = check_effects(changes["data"])
    return report


def csv_files(data):
    files = {"racket-similarity.csv":data["windows"],"racket-contact-clock.csv":data["starts"]}
    if "changes" in data:
        files["racket-sensitivity.csv"]=data["changes"]
    return files


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage",choices=("match","impact"))
    args = parser.parse_args()
    if args.stage=="match":
        investigate()
    else:
        impact()
    detail = collect(args.stage=="impact")
    print({k:len(v)for k,v in csv_files(detail).items()})
    for s in detail["windows"]:
        if s["second"]<0 and s["ms"]==0:
            print(s)
    for r in detail.get("changes",[]):
        print(r["source"],r["task"],r["mode"],r["skip"],r["tp"],r["pred"],r["ref"])

