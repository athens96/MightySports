"""Match camera outputs only to the verified instant and stream. No time optimization."""
from __future__ import annotations

import argparse
from collections import Counter
import math

import numpy as np

from common import HERE,STUDIO,CACHE,OUT,guard,rates,ratio,load,save
from tools.court_audit import audit
from stability import linked
import apidis_raw as src
import apidis_run as runs
import apidis_reference as labels
import apidis_clock as inspect

TAG="apidis-scored"
DENSE=("native","ten","common")
PROXY=("sync","strict")
MODES=(*DENSE,*PROXY)
RADII=(6,12,24)
HORIZONS=(1,2,5)


def ball_record(f,t,ms,centers):
    xy=centers.get(ms)
    b=f["ball"]
    err=None if not b or not xy else math.hypot(1600*b["u"]-xy[0],1200*b["v"]-xy[1])
    return dict(t=t,ms=ms,marked=bool(xy),call=bool(b),hit=err is not None and err<=12,
                distance=err,source=b and b["source"],state=f["status"])


def ball_stats(rows):
    yes=sum(r["marked"] for r in rows)
    sent=sum(r["call"] for r in rows)
    present=sum(r["marked"]and r["call"] for r in rows)
    def result(limit):
        return rates(sum(r["distance"]is not None and r["distance"]<=limit for r in rows),sent,yes)
    hits={str(k):result(k)for k in RADII}
    hit=hits["12"]["tp"]
    assert hit==sum(r["hit"]for r in rows)
    assert hits["6"]["tp"]<=hit<=hits["24"]["tp"]<=present
    sources=Counter(r["source"]for r in rows if r["call"])
    ok=Counter(r["source"]for r in rows if r["hit"])
    return dict(**hits["12"],n=len(rows),hiddenCalls=sent-present,hidden=len(rows)-yes,
                visibleCalls=present,within=ratio(hit,present),r6=hits["6"]["tp"],r24=hits["24"]["tp"],
                methods={k:[ok[k],n]for k,n in sources.items()},status=dict(Counter(r["state"]for r in rows)))


def reference(boxes):
    # Keep an extra unknown position per team for spatial scoring. The final slot is unused.
    order=(*labels.PLAYERS[:5],"A0",*labels.PLAYERS[5:],"B0")
    empty=[math.nan]*4
    assert set(boxes)<=set(order)
    return [*(boxes.get(k,empty)for k in order),empty]


def player_score(frames,truth,scale):
    keys=sorted(set(frames)&set(truth))
    assert keys
    w,h=1600//scale,1200//scale
    ref={k:reference(truth[k]["boxes"])for k in keys}
    known=[k for k in keys if not ({"A0","B0"}&truth[k]["boxes"].keys())]
    first=audit([frames[k]for k in keys],ref,w,h,1000,count=12)
    reserved=audit([frames[k]for k in known],ref,w,h,1000,count=12)
    assert first["samples"]==len(keys)and reserved["samples"]==len(known)
    allp=first["player"]
    use=reserved["player"]
    ident=reserved["identity"]
    m=rates(allp["hit"],allp["detected"],allp["truth"])
    ids=rates(ident["matched"],use["detected"],use["truth"])
    names={}
    by={k:linked(frames[k],ref[k],w,h,names)for k in keys}
    assert sum(int(np.sum(r>=0))for r in by.values())==m["tp"]
    assert sum(int(np.sum(r!=-2))for r in by.values())==m["ref"]
    return dict(samples=len(keys),unknown=len(keys)-len(known),player=m,identity=ids,
                switched=ident["changes"],tracks=ident["ids"]),by


def paired_windows(truth,views):
    """Use the same ten-Hz observation times; require visibility at every original time."""
    assert views["common"].keys()==views["ten"].keys()
    timeline=sorted(truth)
    sparse=sorted(views["ten"])
    pos={k:i for i,k in enumerate(timeline)}
    good=np.array([[name in truth[t]["boxes"]for name in labels.PLAYERS]for t in timeline],dtype=bool)
    shape=[0,1,2,3,4,6,7,8,9,10]
    output={}
    for seconds in HORIZONS:
        data={key:Counter()for key in views}
        count=0;elapsed=0
        for i,t in enumerate(sparse):
            target=t+seconds*1000
            j=int(np.searchsorted(sparse,target))
            j=min([q for q in (j-1,j)if 0<=q<len(sparse)],key=lambda q:abs(sparse[q]-target))
            end=sparse[j]
            if abs(end-target)>60 or end<=t:
                continue
            a,b=pos[t],pos[end]
            if np.diff(timeline[a:b+1]).max()>150 or np.diff(sparse[i:j+1]).max()>200:
                continue
            members=good[a:b+1].all(axis=0)
            if not members.any():
                continue
            elapsed=max(elapsed,abs(end-target))
            count+=int(members.sum())
            states={}
            for name,pred in views.items():
                seq=np.stack([pred[x][shape]for x in sparse[i:j+1]])[:,members]
                assert (seq>=-1).all()
                both=(seq[0]>=0)&(seq[-1]>=0)
                keep=both&(seq[0]==seq[-1])
                complete=keep&(seq==seq[:1]).all(axis=0)
                data[name].update(both=int(both.sum()),kept=int(keep.sum()),continuous=int(complete.sum()))
                states[name]=complete
            for first,other in (("common","ten"),("ten","common")):
                data[first].update(only=int((states[first]&~states[other]).sum()))
        assert data["ten"]["continuous"]-data["ten"]["only"]==data["common"]["continuous"]-data["common"]["only"]
        output[str(seconds)]=dict(eligible=count,maxError=elapsed,**{k:dict(v)for k,v in data.items()})
    return output


def keyed(rows):
    result={round(q["t"]*1000):q for q in rows}
    assert len(result)==len(rows)and list(result)==sorted(result)
    return result


def review(cam,part):
    proxy=part=="sync"
    ref=load(CACHE/labels.TAG/f"{cam}.json")
    detail=load(CACHE/inspect.TAG/f"{cam}.json")
    pred=load(CACHE/runs.TAG/part/f"{cam}.json")
    assert cam==ref["camera"]==pred["camera"]==detail["camera"]
    centers=labels.clock(ref["centers"])
    truth=labels.clock(ref[part])
    result=dict(camera=cam,part=part,info=ref["info"],clock=detail["summary"],scores={},streams={})
    if proxy:
        available=keyed(pred["sync"])
        assert list(available)==pred["times"]==src.ps_clock(cam)
        strict={q["stamp"]:q for q in detail["rows"]if q["known"]}
        assert all(truth[t]["source"]==q["ms"]for t,q in strict.items())
        modes={"sync":{t:available[t]for t in truth},"strict":{t:available[t]for t in strict}}
    else:
        full=keyed(pred["native"])
        sparse=keyed(pred["ten"])
        assert list(full)==pred["times"]==ref["ticks"] and sparse.keys()<=full.keys()
        modes=dict(native=full,ten=sparse,common={k:full[k]for k in sparse})
    mapping={}
    for cell,frames in modes.items():
        a=[ball_record(f,t,truth[t]["source"]if proxy else t,centers)for t,f in frames.items()]
        b=ball_stats(a)
        first=ball_stats([r for r in a if r["t"]<60000])
        athlete,by=player_score(frames,truth,2 if proxy else 1)
        assert first["n"]==athlete["samples"]
        result["scores"][cell]=dict(ball=b,first=first,**athlete)
        result["streams"][cell]=a
        if cell in ("ten","common"):
            mapping[cell]=by
    if not proxy:
        totals=result["scores"]["native"]
        assert totals["ball"]["ref"]==ref["info"]["marked"]
        assert totals["player"]["ref"]==ref["info"]["playerBoxes"]
        x=result["streams"]["ten"];y=result["streams"]["common"]
        assert [(r["t"],r["marked"])for r in x]==[(r["t"],r["marked"])for r in y]
        result["pair"]=dict(tenOnly=sum(r["hit"]and not s["hit"]for r,s in zip(x,y,strict=True)),
            nativeOnly=sum(s["hit"]and not r["hit"]for r,s in zip(x,y,strict=True)),
            both=sum(r["hit"]and s["hit"]for r,s in zip(x,y,strict=True)))
        result["windows"]=paired_windows(truth,mapping)
    else:
        assert result["scores"]["sync"]["player"]["ref"]==ref["info"]["syncBoxes"]
    return result


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--cameras",type=int,nargs="+",choices=src.CAMERAS,default=src.CAMERAS)
    p.add_argument("--part",nargs="+",choices=runs.STREAMS,default=runs.STREAMS)
    args=p.parse_args()
    guard(TAG,[HERE/"apidis_score.py",HERE/"apidis_clock.py",HERE/"apidis_reference.py",
               HERE/"APIDIS.md",HERE/"stability.py",STUDIO/"tools/court_audit.py"])
    for part in args.part:
        for cam in args.cameras:
            q=review(cam,part)
            save(OUT/TAG/f"{part}-{cam}.json",q)
            print(part,cam,[(k,v["ball"]["tp"],v["ball"]["ref"],v["player"]["tp"])for k,v in q["scores"].items()],flush=True)


if __name__=="__main__":
    main()
