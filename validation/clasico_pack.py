"""Join the two El Clásico checks, with per-bin evidence and no event-level data."""
from __future__ import annotations

from common import OUT,file_hash,load
import clasico_losses as loss
import clasico_clock as sync
import clasico_align as aligned
import clasico_score as compare
import clasico_replay as feed

TAGS=[(name,2) for name in (feed.TAG,compare.TAG,sync.TAG,aligned.TAG,loss.TAG)]


def grab(tag,key):
    file=OUT/tag/(key+".json")
    row=load(file)
    if tag!=feed.TAG and row.pop("code")!=file_hash(OUT/(tag+"-implementation.json")):
        raise ValueError("changed code")
    return row,file_hash(file)


def halves(key):
    base,b=grab(compare.TAG,key)
    clock,c=grab(sync.TAG,key)
    align,a=grab(aligned.TAG,key)
    gates,_=grab(loss.TAG,key)
    if align["baseline"]!=b or align["clock"]!=c or gates["baseline"]!=a:
        raise ValueError("different clocks")
    game={k:base[k]for k in ("game","title","source","score","participants","date")}
    for origin,track,comparison,observed in zip(base["halves"],clock["halves"],align["halves"],gates["halves"],strict=True):
        if any(q["half"]!=origin["half"]for q in (track,comparison,observed)):
            raise ValueError("mismatched half")
        details={k:v for k,v in origin.items()if k!="methods"}
        yield dict(**game,**details,cues=track["cues"],times=track["times"],plans=track["plans"],
             native=origin["methods"],methods=comparison["methods"],visibility=observed["methods"])


def collect():
    return [item for key in feed.KEYS for item in halves(key)]


def tables(parts):
    kinds=("halves","control","bands","plans","votes","passes","signals","series","losses")
    result={name:[]for name in kinds}
    for p in parts:
        row={k:p[k]for k in ("game","source","date","title","half")}
        meta={k:v for k,v in p.items()if k not in ("plans","native","methods","visibility","cues","score")}
        result["halves"].append(dict(**meta,home=p["score"][0],away=p["score"][1],cues=sum(p["cues"].values())))
        for mode,plan in p["plans"].items():
            result["plans"].extend(dict(**row,mode=mode,**window)for window in plan)
        for method,x in p["native"].items():
            signal=dict(**row,method=method)
            result["control"].append(dict(**signal,**x["counts"],**{"late_"+k:v for k,v in x["late"].items()}))
            result["bands"].extend(dict(**signal,**v) for v in x["windows"])
            for mode,aligned_row in p["methods"][method].items():
                group=dict(**signal,mode=mode)
                cards=aligned_row["cards"]
                result["passes"].append(dict(**group,**aligned_row["counts"],inCards=cards["inCards"],
                  oneTwo=cards["labelled"],displayed=cards["realTime"],
                  tail=aligned_row["tail"]["target"],tailHit=aligned_row["tail"]["recovered"]))
                for w,score in zip(p["plans"][mode],aligned_row["clock"],strict=True):
                    result["votes"].append(dict(**group,time=w["t"],offset=w["offset"],**score))
                for name,bins in cards["bins"].items():
                    result["series"].append(dict(**group,sequence=name,**bins))
                for name,counts in aligned_row["categories"].items():
                    result["signals"].append(dict(**group,kind=name,**counts))
                for name,steps in p["visibility"][method][mode].items():
                    result["losses"].extend(dict(**group,kind=name,endpoint=k,**values)for k,values in steps.items())
    return {"clasico-"+k+".csv":v for k,v in result.items()}

