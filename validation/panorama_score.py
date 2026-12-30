"""Individual spatial hits, identity counts, timebase controls and persistent motion."""
from __future__ import annotations

import argparse
from collections import Counter

import numpy as np
from scipy.optimize import linear_sum_assignment

from common import HERE, STUDIO, OUT, file_hash, guard, load, rates, save
import panorama_media as media
import panorama_pixels as pixels
import panorama_run as product
from stability import windows
from tools.court_audit import audit

TAG = "panorama-score"
HEIGHT = (6., 10., 16.)
SPANS = (.5, 1, 2, 5)


def revision():
    return guard(TAG, [HERE/f for f in ("PANORAMA_SCORE.md","panorama_score.py","panorama_media.py",
                  "panorama_pixels.py","panorama_run.py","stability.py")] + [STUDIO/"tools/court_audit.py"])


def signature(meta, rev):
    key=meta["seq"]
    return dict(engine=rev, product={k:file_hash(product.path(k,key)) for k in product.MODES},
                clock=file_hash(pixels.target(key)),video=meta["digest"],
                reference=file_hash(media.MOT/"annotations/boxes.parquet"))


def overlap(xywh, detections):
    """Use bottom-centre predictions on the original source image."""
    a=xywh[:,None,:]
    b=detections[None,:,:]
    sides=np.minimum(a[...,:2]+a[...,2:],b[...,:2]+b[...,2:])-np.maximum(a[...,:2],b[...,:2])
    common=np.maximum(sides,0).prod(axis=-1)
    return common/np.maximum(1.,a[...,2:].prod(axis=-1)+b[...,2:].prod(axis=-1)-common)


def match(iou, limit):
    yes=iou >= limit
    a,b=linear_sum_assignment((1+len(iou))*yes+iou,maximize=True)
    keep=yes[a,b]
    return a[keep],b[keep]


def samples(run):
    d=run["result"]
    w,h=d["info"]["sampleWidth"],d["info"]["sampleHeight"]
    rows=[]
    for f in d["frames"]:
        targets=[]
        for person in f["p"]:
            if person[2]=="ref":
                continue
            a,b,x,y=person[3:7]
            if x<=a or y<=b:
                raise ValueError("not a person box")
            targets.append(dict(id=f"{f['scene']}-{person[0]}", u=(x+a)/2/w,v=y/h,w=(x-a)/w,h=(y-b)/h,side="?"))
        if len({q["id"] for q in targets})!=len(targets):
            raise ValueError("duplicate person in one sample")
        rows.append(dict(t=f["t"],scene=f["scene"],status=f["state"],players=targets,ball=None))
    return rows


def detections(row, w, h):
    return np.array([[(p["u"]-p["w"]/2)*w,(p["v"]-p["h"])*h,p["w"]*w,p["h"]*h] for p in row["players"]],float).reshape((-1,4))


def official(rows, truth, meta):
    # The original annotation index can repeat during startup. Use the nominal
    # timeline for association intervals after mapping every frame to its source.
    by_time={round(row["t"]*25):np.vstack([ref,np.full((1,4),np.nan)])
             for row,ref in zip(rows,truth,strict=True)}
    if len(by_time)!=len(rows):
        raise ValueError("ambiguous sample time")
    return audit(rows,by_time,meta["width"],meta["height"],25,22)


def assess(rows, truth, meta, wrong=None):
    if truth.shape!=(len(rows),22,4) or not rows:
        raise ValueError("sample count")
    w,h=meta["width"],meta["height"]
    labels={}
    linked=np.full((len(rows),22),-1,np.int32)
    association=Counter()
    calls,relaxed,naive=0,0,0
    foot=[]
    for i,(r,ref) in enumerate(zip(rows,truth,strict=True)):
        pred=detections(r,w,h)
        if not len(pred):
            continue
        code=[labels.setdefault(p["id"],len(labels)) for p in r["players"]]
        matrix=overlap(ref,pred)
        calls+=len(pred)
        a,b=match(matrix,.5)
        linked[i,a]=np.asarray(code)[b]
        relaxed+=len(match(matrix,.3)[0])
        if wrong is not None:
            naive+=len(match(overlap(wrong[i],pred),.5)[0])
        for j,k in zip(*np.where(matrix>=.5),strict=True):
            association[j,code[k]]+=1
        weights=np.array([.5,1.])
        error=(ref[a,:2]+ref[a,2:]*weights)-(pred[b,:2]+pred[b,2:]*weights)
        foot.extend((np.linalg.norm(error,axis=1)/ref[a,3]).round(7).tolist())
    weights=np.zeros((22,len(labels)),np.int32)
    for (i,j),n in association.items():
        weights[i,j]=n
    identified=int(weights[linear_sum_assignment(weights,maximize=True)].sum())
    detected=linked>=0
    nref=detected.size
    hits=int(detected.sum())
    off=official(rows,truth,meta)
    p=off["player"]
    q=off["identity"]
    if ((p["hit"],p["detected"],p["truth"],q["ids"],q["matched"],off["samples"])
            !=(hits,calls,nref,len(labels),identified,len(rows)) or len(foot)!=hits or hits>relaxed):
        raise ValueError("spatial or identity scorers disagree")
    heights=np.digitize(truth[...,3]*1280/w,HEIGHT)
    bins=[dict(n=int((heights==i).sum()),hit=int(((heights==i)&detected).sum())) for i in range(4)]
    fields=dict(player=rates(hits,calls,nref),identity=rates(identified,calls,nref),
                relaxed=rates(relaxed,calls,nref),ids=len(labels),flips=q["changes"],bins=bins,
                foot=foot,samples=len(rows),play=off["status"].get("play",0))
    if wrong is not None:
        fields["naive"]=naive
    return fields,linked


def firsts(ids):
    out={}
    for j,i in enumerate(ids):
        out.setdefault(i,j)
    return out


def temporal(links, ids, hz):
    # Remove the first native image and any padded copies consistently.
    indices=np.asarray(ids)
    select=indices>0
    stamps=indices[select]
    if np.any(np.diff(stamps)<=0):
        raise ValueError("duplicate image after lead-in")
    output={}
    for seconds in SPANS:
        step=int(seconds*hz)
        if (len(stamps)<=step or np.max(np.abs(stamps[step:]-stamps[:-step]-seconds*25))>1.0001):
            raise ValueError("bad time span")
        z=windows(links[select],step,hz//2)
        if z["eligible"]!=22*(len(stamps)-step):
            raise ValueError("lost reference windows")
        output[str(seconds)]=z
    return output



def evaluate(meta, coordinate, outputs):
    truth=media.table(meta)
    positions={}
    packet={}
    data={}
    for mode,d in outputs.items():
        hz=product.MODES[mode]
        inputs=pixels.source_ids(meta["n"],hz,coordinate["clock"]["offset"],len(d["result"]["frames"]))
        trace=coordinate["modes"][str(hz)]
        if trace["count"]!=len(inputs) or trace["last"]!=inputs[-1]:
            raise ValueError("analysis clock mismatch")
        rows=samples(d)
        actual=truth[inputs]
        control=truth[[k*25//hz for k in range(len(rows))]]
        panel,links=assess(rows,actual,meta,control)
        if coordinate["clock"]["offset"]==0 and panel["naive"]!=panel["player"]["tp"]:
            raise ValueError("unshifted control changed")
        panel.update(frames=trace,windows=temporal(links,inputs,hz),
                     maps=sum(bool(f.get("map")) for f in d["result"]["frames"]))
        packet[mode]=rows
        positions[mode]=firsts(inputs)
        data[mode]=dict(all=panel)
    common=sorted(set.intersection(*(set(subset) for subset in positions.values())))
    matched=[]
    for mode,rows in packet.items():
        series=[rows[positions[mode][i]] for i in common]
        result,links=assess(series,truth[common],meta)
        data[mode]["common"]=result
        matched.append(links>=0)
    x,y=matched
    joint=dict(both=int((x&y).sum()),standard=int((x&~y).sum()),detail=int((~x&y).sum()),none=int((~x&~y).sum()))
    if sum(joint.values())!=len(common)*22:
        raise ValueError("common observations inconsistent")
    return dict(meta=meta,modes=data,clock=coordinate["clock"],shared=len(common),joint=joint)


def path(key):
    return OUT/TAG/(key+".json")


def read(meta, version):
    doc=load(path(meta["seq"]))
    if doc["version"]!=signature(meta,version) or doc["meta"]!=meta:
        raise ValueError("source changed")
    return doc


def versions():
    return (revision(),pixels.revision(),product.revision(),media.revision())


def main():
    selected=versions()
    for key,meta in media.media().items():
        mark=signature(meta,selected[0])
        if not path(key).exists():
            document=pixels.read(meta,selected[1])
            if document["clock"]!=media.timing(meta):
                raise ValueError("incorrect clock")
            recordings={k:product.read(k,meta,selected[2]) for k in product.MODES}
            save(path(key),dict(version=mark,**evaluate(meta,document,recordings)))
        d=read(meta,selected[0])
        print(key,d["shared"],d["joint"],[q["all"]["player"]["tp"] for q in d["modes"].values()],flush=True)
    if versions()!=selected:
        raise ValueError("engine changed")


if __name__=="__main__":
    main()

