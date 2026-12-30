"""Identify exact frame sequences and near-duplicate tennis plays."""
from __future__ import annotations

from collections import Counter, defaultdict
from functools import lru_cache
from itertools import combinations, combinations_with_replacement
from math import sqrt
from pathlib import Path
import time

import cv2 as cv
import numpy as np

from common import OUT, HERE, file_hash, guard, load, save
import racket_views as v

TAG = v.TAG+"-comparison"
REPORT = OUT/TAG/"pairs.json"
MODE = ("prior", "test", "val", "train", "tracknet")
CONTROLS = ("jpeg", "next", "later")
STEPS = 10
BATCH = 256


def offsets(n, fps):
    """Nearest native frame to each grid point. Reject endpoints beyond final PTS."""
    if n < 1 or not 0 < fps <= 120:
        raise ValueError("timing")
    last = int((n-1)/fps*STEPS+1e-8)
    times = np.arange(max(0, last-STEPS+1))[:, None] + np.arange(0, STEPS+1, 2)
    return np.floor(times*(fps/STEPS)+.5).astype("i4")


def small(images):
    if images.dtype != np.uint8 or images.shape[1:] != (90,160):
        raise ValueError("unexpected shape")
    return np.stack([cv.resize(x,(16,9),interpolation=cv.INTER_AREA) for x in images])


def vector(images):
    return np.diff(images.astype(np.int16),axis=0).ravel()


def signatures(tiny,grid):
    moments = np.diff(tiny[grid].astype(np.int16),axis=1).reshape(len(grid),720)
    energy = (moments.astype(np.int64)**2).sum(axis=1)
    usable = energy*4 >= 720
    denom = np.sqrt(np.maximum(1,energy))
    result = np.asarray(moments/denom[:,None],dtype=np.float32)
    return np.flatnonzero(usable), result[usable]


def similarity(left,right,coarse=False):
    a,b = vector(left).astype("i8"),vector(right).astype("i8")
    e1,e2 = int(a @ a),int(b @ b)
    if min(e1,e2)==0 or (coarse and min(e1,e2)*4 < len(a)):
        return None
    return int(a @ b) / sqrt(e1*e2)


def check_window(left,right):
    c = similarity(small(left),small(right),True)
    f = similarity(left,right)
    err = float(np.abs(left.astype(np.int16)-right).mean())
    keep = c is not None and c>=.60 and err<=8 and f is not None and f>=.75
    return dict(usable=c is not None, coarse=round(c,8) if c is not None else None, error=round(err,8),
                motion=round(f,8) if f is not None else None, hit=keep)


def controls(images,grid):
    if not len(grid):
        return {}
    i = len(grid)//3
    span = grid[i]
    original = images[span]
    alt = []
    for image in original:
        valid, encoded = cv.imencode(".jpg",image,[cv.IMWRITE_JPEG_QUALITY,72])
        if not valid:
            raise ValueError("JPEG control")
        alt.append(cv.imdecode(encoded,cv.IMREAD_GRAYSCALE))
    data = {"jpeg":np.stack(alt)}
    if span[-1]+1 < len(images):
        data["next"] = images[span+1]
    if i+2*STEPS < len(grid):
        data["later"] = images[grid[i+2*STEPS]]
    return {k:dict(start=i,**check_window(original,r)) for k,r in data.items()}


def same_frames(a,b):
    """Ordered longest continuous overlap and unique shared images, including stills."""
    links = defaultdict(list)
    for j,key in enumerate(b):
        links[key].append(j)
    prior = {}
    shared = set()
    best = times = 0
    left = right = None
    for i,key in enumerate(a):
        now = {}
        if key in links:
            shared.add(key)
        for j in links.get(key,()):
            n = prior.get(j-1,0)+1
            now[j] = n
            if n > best:
                best,left,right = n,i-n+1,j-n+1
            times += 1
        prior = now
    return dict(shared=len(shared),links=times,longest=best,left=left,right=right,identical=a==b)


def exact(sequences):
    index = defaultdict(list)
    for i,seq in enumerate(sequences):
        for name in set(seq):
            index[name].append(i)
    pairs = {pair for matched in index.values() if len(matched)>1 for pair in combinations(matched,2)}
    return {k:same_frames(sequences[k[0]],sequences[k[1]]) for k in sorted(pairs)}


def collect(table):
    records, fingerprints, controls_by_id = [], [], []
    thumbs, grids, owners, rows, matrices = [], [], [], [], []
    locked = v.lock()
    for i,(uid,r) in enumerate(table.items()):
        cache, audit = v.paths(uid)
        facts = load(audit)
        if (facts["locked"] != locked or any(facts[k] != n for k,n in r.items())
                or facts["store"] != file_hash(cache)):
            raise ValueError("changed input " + uid)
        with np.load(cache,allow_pickle=False) as f:
            digest,frames = f["digest"],f["thumb"]
        keys = [row.tobytes() for row in digest]
        if (len(set(keys)) != facts["distinct"] or len(keys) != r["n"] or len(frames) != r["n"]
                or digest.shape != (len(frames),32)):
            raise ValueError("inconsistent frame counts " + uid)
        small_views = small(frames)
        grid = offsets(len(frames),r["fps"])
        usable, codes = signatures(small_views,grid)
        for task,check in controls(frames,grid).items():
            controls_by_id.append(dict(key=uid,mode=r["mode"],task=task,**check))
        thumbs.append(small_views)
        grids.append(grid)
        records.append(dict(**r,distinct=facts["distinct"],errMs=facts["errMs"],windows=len(grid),used=len(codes)))
        fingerprints.append(keys)
        matrices.append(codes)
        owners.extend([i]*len(codes))
        rows.extend(usable)
    return (records,fingerprints,controls_by_id,thumbs,grids,np.array(owners,dtype="i4"),
            np.array(rows,dtype="i4"),np.vstack(matrices))


@lru_cache(maxsize=32)
def pictures(uid):
    with np.load(v.paths(uid)[0],allow_pickle=False) as f:
        return f["thumb"]


def family(a,b):
    return (a,b) if MODE.index(a) <= MODE.index(b) else (b,a)


def base_tables(clips):
    by_type = {k:Counter() for k in combinations_with_replacement(MODE,2)}
    for a,b in combinations(clips,2):
        slot = by_type[family(a["mode"],b["mode"])]
        slot["pairs"] += 1
        slot["observed"] += int(bool(a["used"] and b["used"]))
        slot["windows"] += a["windows"]*b["windows"]
        slot["used"] += a["used"]*b["used"]
    return by_type



def near(clips,thumbs,grids,owners,rows,matrix,by_type,loader=pictures,log=False):
    """FP32 matrix product finds a superset, integer dot products decide borderline cases."""
    n = len(owners)
    start = time.monotonic()
    pairs = {}
    checked = 0
    for lower in range(0,n,BATCH):
        upper = min(n,lower+BATCH)
        cut = int(owners[lower])
        first = int(np.searchsorted(owners,cut,side="right"))
        product = matrix[lower:upper] @ matrix[first:].T
        # Slack exceeds the rounding bound of a 720-term float32 dot of normalised vectors.
        x,y = np.nonzero(product >= .5998)
        for j,k in zip(x+lower,y+first):
            a,b = int(owners[j]),int(owners[k])
            if b <= a:
                continue
            t,u = int(rows[j]),int(rows[k])
            ta,tb = grids[a][t],grids[b][u]
            c = similarity(thumbs[a][ta],thumbs[b][tb],True)
            if c is None or c < .6:
                continue
            slot = by_type[family(clips[a]["mode"],clips[b]["mode"])]
            slot["coarse"] += 1
            left = loader(clips[a]["key"])[ta]
            right = loader(clips[b]["key"])[tb]
            err = float(np.abs(left.astype(np.int16)-right).mean())
            if err > 8:
                continue
            slot["level"] += 1
            f = similarity(left,right)
            if f is None or f < .75:
                continue
            slot["positive"] += 1
            item = pairs.setdefault((a,b),{"motion":-1,"alignments":0})
            item["alignments"] += 1
            if f > item["motion"]:
                item.update(start=t,end=u,motion=f,coarse=c,error=err)
        checked += len(x)
        if log and lower % (BATCH*16)==0:
            print("rows",upper,n,checked,len(pairs),round(time.monotonic()-start,2),flush=True)
    for item in pairs.values():
        for field in ("motion","coarse","error"):
            item[field] = round(item[field],8)
    return pairs


def scores(clips,controls_by_id,by_type,same,similar):
    flags = []
    ids = defaultdict(set)
    for a,b in sorted(set(same)|set(similar)):
        u,x = clips[a],clips[b]
        key = family(u["mode"],x["mode"])
        d = by_type[key]
        d["flagged"] += 1
        d["exact"] += int((a,b) in same)
        d["identical"] += int(same.get((a,b),{}).get("identical",False))
        d["similar"] += int((a,b) in similar)
        ids[key].update([a,b])
        flags.append(dict(a=u["key"],b=x["key"],modeA=u["mode"],modeB=x["mode"],
                          **same.get((a,b),{}),**similar.get((a,b),{})))
    columns = "pairs observed windows used coarse level positive flagged exact identical similar".split()
    groups = [dict(a=k[0],b=k[1],involved=len(ids[k]),**{name:int(q[name]) for name in columns})
              for k,q in by_type.items()]
    return dict(clips=clips,groups=groups,checks=controls_by_id,flags=flags)


def signature():
    return guard(TAG,[Path(__file__),HERE/"racket_views.py",HERE/"RACKET_OVERLAP.md"])


def run():
    cv.setNumThreads(1)
    table = v.clips()
    seal = signature()
    start = time.monotonic()
    clips,digests,controls_by_id,thumbs,grids,owners,rows,matrix = collect(table)
    pairs = exact(digests)
    print("vectors",matrix.shape,"shared frames",len(pairs),"elapsed",round(time.monotonic()-start,2),flush=True)
    by_type = base_tables(clips)
    motion = near(clips,thumbs,grids,owners,rows,matrix,by_type,log=True)
    data = scores(clips,controls_by_id,by_type,pairs,motion)
    if sum(q["pairs"] for q in data["groups"]) != len(clips)*(len(clips)-1)//2 or signature()!=seal:
        raise ValueError("incomplete comparison or changed code")
    save(REPORT,dict(seal=seal,views=v.lock(),data=data))
    print("done",len(data["flags"]),round(time.monotonic()-start,2))


if __name__ == "__main__":
    run()

