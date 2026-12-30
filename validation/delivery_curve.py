"""Filter only the added 10 Hz proposals. Replay the actual board without event labels."""
from __future__ import annotations

from math import dist
from itertools import pairwise
import time

from common import OUT,CACHE,HERE,guard,load,save,file_hash
import delivery_span as span
from delivery_span import variants,playback,board,grid,require

TAG="long-path-inputs"
REPORT=OUT/TAG/"all.json"
CHOICES=("native","extended","flank","straight","cross")


def version():
    return dict(code=guard(TAG,[HERE/n for n in ("DELIVERY_CURVE.md","delivery_curve.py","delivery_span.py",
        "delivery_board.py","delivery_inputs.py","camera_inventory.py","common.py")]),
        input=file_hash(span.REPORT),trace=span.version())


def path(key,seen,method):
    return CACHE/TAG/(grid.tag(key,seen)+"-"+method+".json")


def signature(key,seen,method,v):
    return dict(series=span.signature(key,seen,v["trace"]),code=v,log=file_hash(span.path(key,seen)),
        method=method,earlier=file_hash(variants.path(key,seen,"long")if method=="long"else
             board.path(key,next(a for a,b,c in board.trials(key)if b==10 and c==seen))))


def criteria(a,b,ball,elapsed):
    require(elapsed>0 and len(ball)>=3 and all(len(p)==2 for p in ball),"continuous pass")
    def wing(y):return -1 if y<68/3 else 1 if y>136/3 else 0
    flank=wing(a[1])*wing(b[1])==-1 and abs(a[1]-b[1])>=28
    length=dist(ball[0],ball[-1])
    path_length=sum(dist(p,q)for p,q in pairwise(ball))
    require(length<=path_length+1.e-6,"path chord")
    speed=length/elapsed
    direct=length/path_length if path_length else 0.
    straight=speed>=10 and direct>=.8
    return dict(flank=flank,straight=straight,cross=flank and straight,distant=dist(a,b)>58)


def added(edge,number,frames,index):
    start,end=(index[edge["scene"],edge[k]]for k in ("from","t"))
    require(start<end and frames[end]["scene"]==frames[start]["scene"],"local half")
    def foot(i,tag):
        require(frames[i]["owner"]==tag,"same contact")
        return next(p[7:]for p in frames[i]["p"]if p[0]==tag)
    a=foot(start,edge["track"])
    b=foot(end,edge["other"])
    points=[f["b"][4:]for f in frames[start:end+1]]
    checks=criteria(a,b,points,edge["t"]-edge["from"])
    event={k:edge[k]for k in span.KEYS}
    require(event["from"]<event["t"]<event["known"],"prefix clock")
    return dict(tag=checks,event=dict(event,id=f"new-{number}",type="pass",source="motion"))


def alternate(original,extra,choice):
    require(choice in CHOICES,"registered gate")
    take=[r["event"]for r in extra if choice=="extended"or r["tag"].get(choice,False)]
    both=sorted([*original,*take],key=lambda r:(r["scene"],r["t"]))
    require(len({r["id"]for r in both})==len(both)and all(
        a["known"]<=b["known"] and (a["scene"]!=b["scene"]or a["t"]<=b["from"])for a,b in pairwise(both)),
        "in-order causal proposals")
    return both


def trial(key,meta,seen,frames,method,v,log):
    if method=="native":
        tag=next(a for a,hz,direct in board.trials(key)if hz==10 and direct==seen)
        version=v["trace"]["engine"]
        _,old,base=board.read(key,tag,10,seen,version["app"],version["board"])
        events=old["events"]
        previous={k:base[k]for k in ("names","answers","checks")}
    else:
        events,previous=variants.read(key,seen,method,v["trace"]["engine"])
    require([r["owner"]for r in frames]==[r[3 if method=="native"else 4]for r in log["frames"]],
        "all observed owners")
    index={(f["scene"],f["t"]):i for i,f in enumerate(frames)}
    edges=log["outputs"][method]["edges"]
    extra=[added(e,i,frames,index)for i,e in enumerate(edges)if "both"in e["arms"]and "native"not in e["arms"]]
    all_events=alternate(events,extra,"extended")
    require([{k:r[k]for k in span.KEYS}for r in all_events if r["type"]=="pass"]==span.select(edges,"both"),
        "same proposed events")
    used=alternate(events,extra,"cross")
    output=variants.assemble(frames,used,meta)
    if len(used)==len(events):require(previous==output,"identical replay on unchanged events")
    return dict(extra=extra,passes=sum(e["type"]=="pass"for e in events),replay=output)


def prepare(key,seen,v):
    if all(path(key,seen,k).exists()for k in span.MODES):return
    meta=load(board.BASE/(key+".json"))
    log=span.read(key,seen,v["trace"])
    frames=list(playback.observations(meta,10,seen))
    require([(r["scene"],r["t"])for r in frames]==[(a[0],a[1])for a in log["frames"]],"same input frames")
    for method in span.MODES:
        dest=path(key,seen,method)
        if dest.exists():continue
        if method=="long":
            for f in frames:f["owner"]=playback.identified(f["p"],f["b"][4:]or None,grid.R5,.25)
        stamp=signature(key,seen,method,v)
        results=trial(key,meta,seen,frames,method,v,log)
        require(stamp==signature(key,seen,method,v),"identical logs")
        save(dest,dict(stamp=stamp,data=results))


def read(key,seen,method,v):
    data=load(path(key,seen,method))
    require(data["stamp"]==signature(key,seen,method,v),"same reviewed events")
    return data["data"]


def main():
    start=time.monotonic()
    v=version()
    source=load(span.REPORT)
    require(source["signature"]==v["trace"]and len(source["targets"])==46,"all 10Hz inputs")
    trials={}
    for key in board.roster():
        for seen in variants.scopes(key):
            p=span.path(key,seen)
            require(file_hash(p)==source["targets"][p.name]["file"],"same pass clocks")
            prepare(key,seen,v)
            for method in span.MODES:
                result=read(key,seen,method,v)
                dest=path(key,seen,method)
                trials[dest.name]=file_hash(dest)
            print(len(trials),key,seen,round(time.monotonic()-start,2),flush=True)
    require(len(trials)==92 and v==version(),"read-only review")
    save(REPORT,dict(data=trials,version=v))


if __name__=="__main__":main()
