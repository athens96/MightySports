"""Evaluate pass/card labels only after all clock curves have been fixed."""
from __future__ import annotations

from itertools import pairwise

from common import HERE,OUT,guard,file_hash,load,save
from clasico_score import align,source,matches,breakdown,combinations,TAG as BASE
import clasico_clock as sync
import clasico_replay as capture

TAG="clasico-aligned"


def remap(events,plan):
    out=[]
    origins=[]
    for e in events:
        j=min(int(e["known"]//sync.STEP),len(plan)-1)
        if not plan[j]["t"]<=e["known"]<plan[j]["t"]+sync.STEP+.2:
            raise ValueError("different time band")
        delta=plan[j]["offset"]
        r=dict(e)
        for k in ("from","t","known"):
            r[k]=round(e[k]-delta,7)
        if not r["from"]<r["t"]<r["known"]:
            raise ValueError("noncausal correction")
        out.append(r)
        if r["type"]=="pass":
            origins.append(j)
    return out,origins


def assess(item,refs,plan,native):
    events,bins=remap(item["events"],plan)
    pred=[p for p in events if p["type"]=="pass"]
    pairing=align(pred,refs)
    recovered={j for i,j in pairing}
    app={i for i,j in pairing}
    old=recovered if native is None else native
    cards=combinations(refs,len(refs),dict(events=events),item["cards"])
    if cards["matches"]!=len(recovered):
        raise ValueError("card pairing")
    cards.pop("returns")
    counts=dict(hit=len(recovered),calls=len(pred),target=len(refs),gain=len(recovered-old),
                loss=len(old-recovered),shared=len(recovered&old),negative=sum(e["from"]<0 for e in pred),
                shifted=len(align(pred,refs,offset=15)),swap=len(align(pred,refs,swap=True)),
                reversed=sum(r["from"]<l["from"]for l,r in pairwise(pred)))
    clock=[dict(calls=0,hit=0,target=0,recovered=0) for _ in plan]
    for i,j in enumerate(bins):
        clock[j]["calls"]+=1
        clock[j]["hit"]+=int(i in app)
    # Target bins follow the independent source clock, with an explicit tail
    # for events outside the tracking segment.
    tail=dict(target=0,recovered=0)
    for j,r in enumerate(refs):
        slot=int(r["from"]//sync.STEP)
        w=clock[slot]if slot<len(clock) else tail
        w["target"]+=1
        w["recovered"]+=int(j in recovered)
    return dict(counts=counts,cards=cards,categories=breakdown(refs,recovered),clock=clock,tail=tail),recovered


def game(key,match):
    base=load(OUT/BASE/(key+".json"))
    timeline=load(OUT/sync.TAG/(key+".json"))
    path=capture.FOLDER/(key+".json")
    if file_hash(path)!=base["prediction"] or timeline["code"]!=file_hash(OUT/(sync.TAG+"-implementation.json")):
        raise ValueError("changed inputs")
    frozen=load(path)
    meta,raw,_=source(key,match)
    if not (timeline["events"]==meta["signature"]["events"] and timeline["tracking"]==frozen["signature"]["points"]):
        raise ValueError("different anchors")
    halves=[]
    for h0,h1,h2 in zip(base["halves"],frozen["halves"],timeline["halves"],strict=True):
        h=h1["half"]
        refs=[e for e in raw if e["scene"]==h and e["outcome"]is None]
        if h0["half"]!=h or h2["half"]!=h or len(refs)!=h0["completed"]:
            raise ValueError("different half")
        table={}
        for method in capture.METHODS:
            table[method]={}
            native=None
            for mode in sync.MODES:
                row,found=assess(h1["methods"][method],refs,h2["plans"][mode],native)
                if mode=="raw":
                    old=h0["methods"][method]
                    if (old["cards"]!=row["cards"] or old["categories"]!=row["categories"] or
                        any(row["counts"][k]!=old["counts"][k] for k in ("calls","hit","target","shifted","swap"))):
                        raise ValueError("inconsistent uncorrected results")
                    native=found
                table[method][mode]=row
        halves.append(dict(half=h,methods=table))
    return dict(game=key,clock=file_hash(OUT/sync.TAG/(key+".json")),baseline=file_hash(OUT/BASE/(key+".json")),
                halves=halves)


def main():
    code=guard(TAG,[HERE/n for n in ("clasico_score.py","clasico_clock.py","clasico_align.py","CLASICO_CLOCK.md",
                 "score_combinations.py","matchers.py")])
    for key,match in matches().items():
        q=game(key,match)
        save(OUT/TAG/(key+".json"),dict(code=code,**q))
        print(key,{m:[v["counts"]["hit"]for v in q["halves"][0]["methods"][m].values()]
                   for m in capture.METHODS},flush=True)


if __name__=="__main__":
    main()

