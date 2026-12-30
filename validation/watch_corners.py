"""Blind corner-area observations against the full ordered restart sheet.

The video reader sees no official restart, team, flag, taker or target label.
Only this scoring process opens them. A preparation can be shown well before
the kick, so score its last observed tick, not the banner publication time.
For moves score the detected departure, not receipt. Results keep original
timestamps apart from DFL times aligned using a separate status channel.
"""
from collections import Counter,defaultdict
import argparse
import json
from pathlib import Path
from common import file_hash,load
import feeds
import restart_clock as rs
import restart_taker as rt
from restart_live import align


def episodes(data,heard=False):
    source=[dict(row,reply=False,heard=False) for row in data["setPlays"]]
    last=-1
    for e in source:
        if e["t"]<last or e["end"]<e["t"] or e["corner"]["stage"] not in ("setup","route"):
            raise ValueError("set play order")
        last=e["end"]
    if not heard:return source
    for row in data["rows"]:
        q=row.get("corner")
        if not q:continue
        candidates=[e for e in source if e["scene"]==row["scene"] and e["t"]<=row["observed"]<=e["end"] and
            all(q[k]==e["corner"][k] for k in ("stage","flag","attack"))]
        if len(candidates)!=1:raise ValueError("unmatched on-screen observation")
        item=candidates[0]
        item["heard"]=True
        item["reply"]|=row.get("answerAt") is not None
    return [x for x in source if x["heard"]]


def pair(observed,refs,stage):
    tally=Counter(reference=sum(r["kind"]=="corner" for r in refs),calls=len(observed))
    if not observed:return tally
    if stage=="route":
        tally["flag_calls"]=sum(x["corner"].get("byFlag") is True for x in observed)
        tally["wide_calls"]=sum(x["corner"].get("byFlag") is False for x in observed)
    for half in (1,2):
        choices=[v for v in observed if v["scene"]==half]
        targets=[v for v in refs if v["half"]==half]
        when=[round(1000*(x["end"] if stage=="setup" else x["corner"]["departure"])) for x in choices]
        joined=align(when,[x["ms"] for x in targets],2000)
        tally["near"]+=len(joined)
        tally["replies"]+=sum(x.get("reply",False) for x in choices)
        for i,j in joined.items():
            ep=choices[i]
            row=ep["corner"]
            label=targets[j]
            if label["kind"]!="corner":
                tally["other"]+=1
                continue
            tally["kind"]+=1
            if row.get("byFlag") is True:
                tally["flag_kind"]+=1
                tally["flag_actor"]+=int(row["attack"]==label["team"] and row["taker"]==label["taker"])
            elif row.get("byFlag") is False:
                tally["wide_kind"]+=1
            if row["attack"]!=label["team"]:continue
            tally["side"]+=1
            tally["actor"]+=int(row["taker"]==label["taker"])
            tally["replies_linked"]+=int(ep.get("reply",False))
            if label.get("flag") is None:continue
            tally["at_flag"]+=int(row["flag"]==label["flag"])
            if stage=="route" and label.get("area"):
                want=label["area"]=="short"
                got=row["route"]=="short"
                tally["short_compared"]+=1
                tally["short_agreement"]+=int(want==got)
                tally["short_ref"]+=int(want)
                tally["short_pred"]+=int(got)
    return tally


def labels(key,meta):
    players={player["key"]:i for i,player in enumerate(meta["players"],1)}
    refs=list(rt.sheet(key,meta))
    direct=[]
    synced=[]
    flags=[]
    if key.startswith("J"):
        doc=feeds.tree(rs.xmlfile(key))
        flags=iter((e[0].get("TargetArea"),[float(e.get("X-Position")),68.-float(e.get("Y-Position"))])
                   for e in doc.iter("Event") if len(e) and e[0].tag=="CornerKick")
        motions=rs.read(key,rs.version())
        iterator={h:iter(x for x in motions[h-1]["items"] if x["kind"]!="shot") for h in [1,2]}
    for h,ms,kind,person,team in refs:
        area,flag=next(flags) if key.startswith("J") and kind=="corner" else (None,None)
        item=dict(half=h,ms=ms,taker=players[person],team=team,kind=kind,flag=flag,area=area)
        direct.append(item)
        if key.startswith("J"):
            source=next(iterator[h])
            if source["kind"]!=kind:raise ValueError("different annotation order")
            gap=source["gap"]
            synced.append({**item,"ms":ms+gap if gap is not None else None})
    if not synced:return {"source":direct}
    if next(flags,None) or any(next(it,None) for it in iterator.values()):
        raise ValueError("extra annotation")
    return {"source":direct,"aligned":synced}


def evaluate(folder,dev=False):
    info=load(folder/"summary.json")
    groups=defaultdict(Counter)
    headlines=[]
    study=rt.games()
    for k in study:
        split="dev" if k in ["M1",*study[3:6]] else "check"
        if dev and split=="check":continue
        path=folder/f"{k}-{info['rate']}-all.json"
        report=load(path)
        meta=load(feeds.BASE/(k+".json"))
        if report["stamp"]["engine"]!=info["engine"] or report["stamp"]["coordinates"]!=file_hash(feeds.BASE/(k+".npz")):
            raise ValueError("different scene reader or coordinates")
        trials={"all":episodes(report),"spoken":episodes(report,True)}
        refs=labels(k,meta)
        scores={}
        for arm,seen in trials.items():
            for clock,lab in refs.items():
                for stage in ("setup","route"):
                    tally=pair([r for r in seen if r["corner"]["stage"]==stage],lab,stage)
                    name="/".join([meta["source"],arm,clock,stage])
                    scores[name]=tally
                    for sub in (split,"total"):groups[sub+"/"+name].update(tally)
        label_path=rs.xmlfile(k) if k.startswith("J") else rt.source.table(k)
        headlines.append(dict(key=k,split=split,prediction=file_hash(path),labels=file_hash(label_path),scores=scores))
    return dict(hz=info["rate"],engine=info["engine"],scorer=file_hash(Path(__file__)),groups=groups,games=headlines)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--dev",action="store_true")
    args=p.parse_args()
    result=evaluate(args.folder,args.dev)
    with args.out.open("x") as stream:json.dump(result,stream,indent=2,allow_nan=False)
    for k,row in result["groups"].items():
        if k.startswith("total/"):print(k,dict(row))
