"""Paired ball/size checks for the controlled single-view basketball run."""
from __future__ import annotations
import ast
from collections import Counter
import csv
import math
import re
import argparse
from basket_close import CLOSE,REMOTE,D
from common import HERE,OUT,CACHE,load,save,rates,guard

TAG="basket-size"
BRANCHES=("small","large","base","extended")


def reference():
    # CSV cells are short data literals. Do not invoke the dataset script.
    out={}
    with (D/"basketball_tracking.csv").open(encoding="utf-8-sig",newline="")as f:
        for r in csv.DictReader(f):
            name=r["image_name"]
            assert re.fullmatch(r"[1-5]/[0-9]+\.png",name)and name not in out
            s=r["shapes"]
            assert len(s)<1024 and s.count("[")<8 and s.count("{")<6
            shapes=ast.literal_eval(s)
            assert isinstance(shapes,list)and len(shapes)<=1
            if not shapes:
                out[name]=dict(group=name[0],box=None,cover="empty")
                continue
            q=shapes[0]
            assert q["type"]=="box"and q["label"]=="BALL"
            (x,y),(u,v)=q["points"]
            assert 0<=x<u<5000 and 0<=y<v<5000
            cover=q["attributes"]["occluded"]
            assert cover in ("true","false")
            out[name]=dict(group=name[0],box=(x,y,u,v),cover="occluded"if cover=="true"else"visible")
    assert Counter(q["cover"]for q in out.values())==dict(occluded=30,visible=37,empty=3)
    return out


def evaluate(doc,truth,near):
    w,h=doc["w"],doc["h"]
    limit=max(w,h)
    if near:
        valid=truth["box"]is not None
        big=None
        if valid:
            L,T,R,B=truth["box"]
            assert R<=w and B<=h
            cx,cy=(L+R)/2,(T+B)/2
            big=max(R-L,B-T)>limit*.09
    else:
        valid=truth["visible"]
        cx,cy=truth["u"],truth["v"]
        big=None
        assert (w,h)==(truth["w"],truth["h"])
    def inside(u,v):
        if not valid:
            return False
        x,y=u*w,v*h
        return L<=x<=R and T<=y<=B if near else math.hypot(x-cx,y-cy)<=12
    methods=("auto","expanded","fast","detail")if near else("auto","expanded")
    scores={}
    for mode in methods:
        z=doc[mode]
        b=z["ball"]
        hit=precise=False
        if b and valid:
            hit=inside(b["u"],b["v"])
            err=math.hypot(b["u"]*w-cx,b["v"]*h-cy)
            precise=err*1920/limit<=12
        scores[mode]=dict(call=bool(b),hit=hit,scaled12=precise,origin=b["source"]if b else None,status=z["status"])
    stages={}
    for part in BRANCHES:
        items=doc["candidates"][part]
        stages[part]=dict(n=len(items),any=any(inside(u,v)for u,v,q in items),
                          best=bool(items) and inside(*max(items,key=lambda r:r[2])[:2]))
    assert not stages["small"]["any"]or stages["large"]["any"]
    return dict(name=doc["name"],w=w,h=h,valid=valid,group=truth["group"]if near else str(truth["game"]),
                cover=truth["cover"]if near else "visible"if valid else "hidden",
                large=big,modes=scores,stages=stages)


def comparison(a,mode):
    included=[x for x in a if x["valid"]]
    values=[x["modes"][mode]for x in a]
    stats=rates(sum(x["hit"]for x in values),sum(x["call"]for x in values),len(included))
    return dict(**stats,scaled12=sum(q["scaled12"]for q in values),
                unlabeled=sum(not x["valid"] and x["modes"][mode]["call"]for x in a),
                omitted=len(a)-len(included),sources=dict(Counter(q["origin"]for q in values if q["call"])))


def summarize(a):
    modes={name:comparison(a,name)for name in a[0]["modes"]}
    stages={k:dict(any=sum(q["stages"][k]["any"]for q in a),best=sum(q["stages"][k]["best"]for q in a),
                   boxes=sum(q["stages"][k]["n"]for q in a))for k in BRANCHES}
    gain=sum(q["modes"]["expanded"]["hit"]and not q["modes"]["auto"]["hit"]for q in a)
    loss=sum(not q["modes"]["expanded"]["hit"]and q["modes"]["auto"]["hit"]for q in a)
    return dict(n=len(a),modes=modes,stages=stages,gain=gain,loss=loss)


def score(near):
    key=CLOSE if near else REMOTE
    ref=reference()if near else {str(r["stamp"]):r for r in load(CACHE/"instant-reference.json")}
    assert len(ref)==(70 if near else 364)
    rows=[]
    for ident,q in sorted(ref.items()):
        doc=load(CACHE/key/(ident.replace("/","_")+".json"))
        assert doc["name"]==ident
        if not near:
            base=load(CACHE/f"deepsport-auto/{ident}.json")["views"][q["camera"]]
            assert base["ball"]==doc["auto"]["ball"]and base["status"]==doc["auto"]["status"]
            assert base["players"]==doc["auto"]["people"]
        rows.append(evaluate(doc,q,near))
    stats=summarize(rows)
    if near:
        stats["subsets"]={}
        for name,predicate in {"visible":lambda q:q["cover"]=="visible","occluded":lambda q:q["cover"]=="occluded",
                               "small":lambda q:q["large"]is False,"large":lambda q:q["large"]is True}.items():
            stats["subsets"][name]=summarize([r for r in rows if predicate(r)])
        assert stats["subsets"]["large"]["n"]==55
    else:
        a=stats["modes"]["auto"]
        assert (a["tp"],a["pred"],a["ref"])==(54,153,320)
    stats["groups"]=len({q["group"]for q in rows})
    return dict(source=key,rows=rows,summary=stats)


def collect():
    return {k:load(OUT/TAG/f"{k}.json")["summary"]for k in ("near","remote")}


def csv_rows():
    for key in ("near","remote"):
        for r in load(OUT/TAG/f"{key}.json")["rows"]:
            item=dict(source=key,frame_id=r["name"],group=r["group"],cover=r["cover"],large_reference=r["large"])
            for name,z in r["modes"].items():
                item.update({name+"_"+field:value for field,value in z.items()})
            for name,z in r["stages"].items():
                item.update({"stage_"+name+"_"+field:value for field,value in z.items()})
            yield item


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--near",action="store_true")
    args=p.parse_args()
    guard("basket-size",[HERE/"score_close.py",HERE/"BASKET_CLOSE.md"])
    for key in (("near",)if args.near else ("near","remote")):
        record=score(key=="near")
        save(OUT/TAG/f"{key}.json",record)
        q=record["summary"]
        print(key,[(s,v["tp"],v["pred"],v["ref"])for s,v in q["modes"].items()],q["stages"],flush=True)


if __name__=="__main__":
    main()
