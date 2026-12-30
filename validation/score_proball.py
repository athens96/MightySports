"""Score frame selections and aggregate empty/visible and multi-ball cases separately."""
from __future__ import annotations

import argparse
import collections
import csv
import math
from pathlib import Path

from common import CACHE,OUT,load,ratio,rates,save,summarize
from proball import BASE,TAG,ticks


def reference():
    with (BASE/"metadata.csv").open(encoding="utf-8-sig",newline="")as f:
        labels=collections.defaultdict(dict)
        for q in csv.DictReader(f):
            name=q["video_source"]
            i=int(q["frame_index"])
            fpath=Path(q["file_path"])
            if fpath!=Path("data",q["visibility"],f"{name}_{i:06d}.jpg")or i in labels[name]:
                raise ValueError("invalid or duplicate entry")
            n=int(q["bboxes_count"])
            if (n>0)!=(q["visibility"]=="visible"):
                raise ValueError("conflicting label")
            path=(BASE/fpath).with_suffix(".txt")
            boxes=[]
            if n:
                for line in path.read_text().splitlines():
                    if not line.strip():
                        continue
                    tag,x,y,w,h=map(float,line.split())
                    if tag!=0 or not (0<=x<=1 and 0<=y<=1 and 0<w<=1 and 0<h<=1):
                        raise ValueError((name,i,"invalid box"))
                    boxes.append((x,y,w,h))
            if len(boxes)!=n:
                raise ValueError((name,i,"bad count"))
            labels[name][i]=boxes
    return labels


def describe(items):
    found=[i for i in items if i["n"]>0]
    empty=[i for i in items if i["n"]==0]
    calls=sum(r["call"]for r in items)
    hits=sum(r["hit"]for r in found)
    return dict(image=rates(hits,calls,len(found)),object=rates(hits,calls,sum(r["n"]for r in found)),
                hidden=len(empty),hiddenCalls=sum(r["call"]for r in empty),samples=len(items),
                multi=sum(r["n"]>1 for r in found),state=dict(collections.Counter(r["state"]for r in items)))


def compare(j,doc,boxes):
    b=j["ball"]
    hit=False
    error=None
    if b and boxes:
        hit=any(2*abs(b[0]-x)<=w+1e-10 and 2*abs(b[1]-y)<=h+1e-10 for x,y,w,h in boxes)
        error=min(math.hypot((b[0]-x)*doc["width"],(b[1]-y)*doc["height"]) for x,y,_,_ in boxes)
    return dict(i=j["i"],t=j["t"],n=len(boxes),hit=hit,call=bool(b),state=j["state"],
                method=b[3]if b else None,dist=round(error,3)if error is not None else None,
                size=round(max(boxes[0][2]*doc["width"],boxes[0][3]*doc["height"]),2)if len(boxes)==1 else None)


def main(partial):
    truth=reference()
    print("manifest",len(truth),collections.Counter(len(b)for seq in truth.values() for b in seq.values()))
    for base in sorted(CACHE.glob(TAG+"-*")):
        tests=[]
        for name,labels in truth.items():
            src=base/(name+".json")
            if partial and not src.is_file():
                continue
            doc=load(src)
            if doc["key"]!=name or doc["n"]!=len(labels):
                raise ValueError("clip mismatch")
            frames=[]
            hz={"standard":6,"detail":10}[doc["mode"]]
            for f,pair in zip(doc["frames"],ticks(doc["n"],hz,doc["assumed"]),strict=True):
                if (f["i"],f["t"])!=pair:
                    raise ValueError("wrong clock")
                frames.append(compare(f,doc,labels[f["i"]]))
            tests.extend(frames)
            row={k:doc[k]for k in ("key","width","height","n","mode","assumed")}
            save(OUT/base.name/(name+".json"),dict(**row,**describe(frames),tests=frames))
        print(base.name,describe(tests))


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--partial",action="store_true")
    main(cli.parse_args().partial)

