"""Screen every cross-release pair. Block averages give a lower bound on the fine RMS."""
from __future__ import annotations

from collections import Counter, defaultdict
from pathlib import Path
import time

import numpy as np

from common import OUT, HERE, file_hash, guard, load, save
import sideline_images as images
from sideline_images import PHOTO, H, W, src, require

TAG = "sideline-match"
REPORT = OUT / TAG / "report.json"
ORDER = ("test","valid","train")
BLOCK = 10
PARTS = 144
STRIDE = 128


def summary(data):
    require(data.ndim==3 and data.shape[1:]==(H,W) and data.dtype==np.uint8, "input sheets")
    array = data.reshape(-1,H//BLOCK,BLOCK,W//BLOCK,BLOCK)
    area = array.sum(axis=(2,4),dtype=np.int64).reshape(len(array),-1)
    total = area.sum(axis=1)
    centered = area.astype(np.float64)/BLOCK**2 - total[:,None]/(H*W)
    return centered, total, (centered**2).sum(axis=1)


def possible(base,query):
    a,mean_a,norm_a = base
    b,mean_b,norm_b = query
    # Values are 8 bit and each dot product is of length 144. Recheck at the native
    # thumbnail resolution using integers, including all boundary cases.
    for start in range(0,len(b),STRIDE):
        stop = start+STRIDE
        diff = b[start:stop] @ a.T
        diff *= -2
        diff += norm_b[start:stop,None]
        diff += norm_a
        row,col = np.nonzero(diff <= 16*PARTS+1e-4)
        row += start
        keep = np.abs(mean_b[row]-mean_a[col]) <= 8*H*W
        yield col[keep],row[keep]


def verifiable(label,locked,subset):
    p,ref = images.cache(label)
    info = load(ref)
    meta = info["meta"]
    require(meta["part"]==subset and meta["label"]==label and meta["signature"]==locked
            and info["images"]==file_hash(p),"intact thumbnails")
    data = np.load(p,mmap_mode="r",allow_pickle=False)
    require(data.shape==(meta["n"],H,W) and data.dtype==np.uint8,"dimensions")
    controls = [dict(label=label,part=subset,method=method,**stats)
                for method,stats in info["controls"].items()]
    return data,controls


def prepare(signature):
    names,groups,series,controls = [],[],[],[]
    for part in ORDER:
        data,checks = verifiable(part,signature,part)
        series.append(data)
        controls.extend(checks)
        _,members = images.sheet(part)
        names.extend(f"{part}-{i:05}" for i in range(len(members)))
        groups.extend(members)
    require(Counter(groups)==PHOTO and len(names)==len(set(names))==22816,"camera partitions")
    return np.concatenate(series),names,groups,controls


def design():
    return guard(TAG,[Path(__file__),HERE/"SIDELINE.md",HERE/"sideline_images.py"])


def row(values):
    top = min(values,key=lambda p:(p["score"],p["mean"],p["source"],p["index"]),default=None)
    return dict(flag=len(values),photos=len({q["source"]for q in values}),
                videos=len({q["clip"]for q in values}),frames=len({(q["clip"],q["index"])for q in values}),
                exact=sum(q["same"]for q in values),weak=sum(q["low"]for q in values),
                bestRMS=top["rms"] if top else None,bestMean=top["mean"] if top else None,
                bestPhoto=top["source"] if top else None,bestFilm=top["clip"] if top else None,
                bestFrame=top["index"] if top else None)


def compare(photos,names,buckets,coarse,clip,part,movie):
    subset = summary(movie)
    pairs = defaultdict(list)
    stages = Counter()
    for left,right in possible(coarse,subset):
        for i,j in zip(left,right):
            family = buckets[i]
            stages[family] += 1
            q = images.difference(photos[i],movie[j])
            if q["hit"]:
                pairs[family].append(dict(source=names[i],clip=clip,index=int(j),**q))
    lines = []
    for k,n in Counter(buckets).items():
        lines.append(dict(part=part,clip=clip,group=k,n=n,comparisons=n*len(movie),coarse=stages[k],**row(pairs[k])))
    return pairs,lines


def execute():
    locked = images.code()
    method = design()
    start = time.monotonic()
    photos,names,buckets,controls = prepare(locked)
    coarse = summary(photos)
    details,sets = [],[]
    index = defaultdict(list)
    tick = 0
    for part in ORDER:
        with src.open_split(part,verify=False) as (_,keys,_digest):
            for clip in keys:
                movie,checks = verifiable(clip,locked,part)
                require(len(movie)==src.N,"complete broadcast")
                controls.extend(checks)
                matches,rows = compare(photos,names,buckets,coarse,clip,part,movie)
                details.extend(rows)
                for group,items in matches.items():
                    index[part,group].extend(items)
                tick += 1
                if tick%5==0 or tick==164:
                    print(tick,clip,sum(q["coarse"]for q in details),sum(q["flag"]for q in details),
                          round(time.monotonic()-start,2),flush=True)
        for group,n in PHOTO.items():
            members = [d for d in details if d["group"]==group and d["part"]==part]
            sets.append(dict(part=part,group=group,n=n,clips=len(members),
                             comparisons=sum(d["comparisons"]for d in members),
                             coarse=sum(d["coarse"]for d in members),**row(index[part,group])))
    require(design()==method and images.code()==locked,"same analysis")
    all_candidates = [q for matches in index.values() for q in matches]
    data = dict(controls=controls,rows=details,sets=sets,all=row(all_candidates))
    checked(data)
    save(REPORT,dict(input=locked,authoring=method,results=data))



def checked(d):
    per_part = {}
    for name in ORDER:
        with src.open_split(name,verify=False) as (_,keys,_digest):
            per_part[name] = set(keys)
    groups = {(k,c) for k in ORDER for c in PHOTO}
    codes = {(k,c,b) for k,c in groups for b in per_part[k]}
    links = defaultdict(list)
    total = Counter()
    for r in d["rows"]:
        k,c,b = r["part"],r["group"],r["clip"]
        require((k,c,b) in codes,"unknown or duplicate clip")
        codes.remove((k,c,b))
        links[k,c].append(r)
        require(r["n"]==PHOTO[c] and r["n"]*src.N==r["comparisons"]
                and 0<=r["exact"]<=r["flag"]<=r["coarse"]<=r["comparisons"]
                and 0<=r["weak"]<=r["flag"] and r["videos"]==int(r["flag"]>0)
                and 0<=r["frames"]<=min(src.N,r["flag"]) and 0<=r["photos"]<=min(PHOTO[c],r["flag"]) and
                r["flag"]<=r["frames"]*r["photos"], "impossible candidate counts")
    require(not codes,"missing sequence")
    for r in d["sets"]:
        key = k,c = r["part"],r["group"]
        require(key in groups and r["clips"]==len(per_part[k]) and r["n"]==PHOTO[c], "summed splits")
        groups.remove(key)
        for f in ("comparisons","coarse","flag","exact","frames","videos","weak"):
            require(r[f]==sum(q[f]for q in links[key]),"clip sum "+f)
            total[f]+=r[f]
        require(max(q["photos"]for q in links[key])<=r["photos"]<=min(r["n"],sum(q["photos"]for q in links[key])),
                "unique photos")
    for r in [d["all"],*d["sets"],*d["rows"]]:
        for fld in ("bestPhoto","bestFilm","bestFrame","bestMean","bestRMS"):
            require((r[fld] is not None)==(r["flag"]>0),"candidate detail missing")
        if r["flag"]:
            require(0<=r["bestMean"]<=8 and 0<=r["bestRMS"]<=4 and 0<=r["bestFrame"]<src.N,
                    "candidate criterion")
    require(not groups and total["comparisons"]==2_806_368_000,"cross-source pairs")
    for field in ("flag","exact","weak"):
        require(total[field]==d["all"][field],"overall counts "+field)
    for field in ("photos","videos","frames"):
        require(max(r[field]for r in d["sets"])<=d["all"][field]<=sum(r[field]for r in d["sets"]),
                "deduplicated "+field)
    targets = {(k,k,f):(images.index.cam.GROUPS[k][0]+24)//25 for f in ("jpeg","different") for k in ORDER}
    targets.update({(k,u,f):n for k in ORDER for u in per_part[k] for f,n in (("next",30),("later",20))})
    for z in d["controls"]:
        item = z["part"],z["label"],z["method"]
        require(targets.pop(item,None)==z["n"] and 0<=z["same"]<=z["hit"]<=z["n"]
                and 0<=z["weak"]<=min(z["low"],z["hit"]) and z["low"]<=z["n"], "control count")
    require(not targets,"all controls present")
    return d


def collect():
    q = load(REPORT)
    require(q["input"]==images.code() and q["authoring"]==design(),"comparison implementation")
    return checked(q["results"])


def csv_files(d):
    return {"reuse-conditions.csv":d["sets"],"reuse-clips.csv":d["rows"],"reuse-controls.csv":d["controls"]}


if __name__=="__main__":
    execute()
    data = collect()
    print(data["all"])
    print({k:len(v)for k,v in csv_files(data).items()})

