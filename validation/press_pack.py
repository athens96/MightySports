"""Published aggregates for StatsBomb possession and shot windows. No coordinates or identities."""
from __future__ import annotations

from common import load,OUT,file_hash
from press_pairs import LABELS,KINDS,VIEWS,TAG
import press_audit as audit
import press_zones as zones
import press_windows as src

TAGS=[(src.TAG,425),(TAG,1),(audit.TAG,1),(zones.TAG,1)]


def stable(tag):
    row=load(OUT/tag/"summary.json")
    if row.pop("revision")!=file_hash(OUT/(tag+"-implementation.json")):
        raise ValueError("outcome code changed "+tag)
    return row


def collect():
    body=stable(TAG)
    extra=stable(audit.TAG)
    grid=stable(zones.TAG)
    totals=body["groups"]["all"]
    if (tuple(body["labels"])!=LABELS or totals["eligible"]!=417 or
        totals["input"]["eligible"]!=grid["counts"]["eligible"] or
        totals["input"]["eligible"]!=extra["counts"]["eligible"] or
        tuple(body["groups"])!=tuple(grid["groups"])):
        raise ValueError("changed coverage")
    for group,values in body["groups"].items():
        zones.verify(grid["groups"][group],values["results"]["all"])
    for game,reference,check in zip(body["games"],extra.pop("rows"),grid.pop("checks"),strict=True):
        if (game["key"]!=reference.pop("key")or game["key"]!=check.pop("key")or
            game["input"]["eligible"]!=reference["eligible"]or reference["eligible"]!=check["eligible"]):
            raise ValueError("misaligned pressure result")
        game["clock"]=reference
        game["location"]=check
    body["checks"]=extra
    body["sectors"]=grid
    return body


def summary_row(r):
    row=dict(cells=r["cells"],shared=r["shared"],weight=r["weight"])
    for s,arm in enumerate(("adjust","met")):
        row[arm+"Total"]=r["raw"][s][0]
        row[arm+"Kept"]=r["kept"][s]
        for j,metric in enumerate(LABELS):
            row[arm+"_"+metric]=r["raw"][s][j+1]
            row[arm+"Paired_"+metric]=r["adj"][s][j]
    return row


def effects(key,r):
    for i,metric in enumerate(LABELS):
        count=[g[0]for g in r["raw"]]
        nums=[g[1+i]for g in r["raw"]]
        row=dict(**key,metric=metric,cells=r["cells"],shared=r["shared"],weight=r["weight"],
                 fixtures=r["fixtures"],both=r["both"],compared=r["compared"],
                 adjustTotal=count[0],metTotal=count[1],adjustKept=r["kept"][0],metKept=r["kept"][1],
                 adjustOutcome=nums[0],metOutcome=nums[1])
        for j,mode in enumerate(("raw","paired")):
            for s,arm in enumerate(("Adjust","Met")):
                row[mode+arm]=(round(nums[s]/count[s],9)if count[s]else None)if not j else r["adj"][s][i]
            for edge in ("lo","hi"):
                row[mode+"_"+edge]=r[edge][j][i]if r[edge]else None
            row[mode+"Positive"]=r["positive"][j][i]
            row[mode+"Negative"]=r["negative"][j][i]
            row[mode+"Valid"]=r["valid"][j]
        yield row


def tables(d):
    items={k:[]for k in ("scope","games","effects","clock","zones","timing")}
    for g in d["games"]:
        meta=dict(game=g["key"],competition=g["group"])
        items["scope"].append(dict(**meta,**g["input"],**{"position_"+k:v for k,v in g["location"].items()}))
        items["clock"].append(dict(**meta,**g["clock"]))
        for kind,item in g["raw"].items():
            items["games"].append(dict(**meta,kind=kind,**summary_row(item)))
    for name,srcgroup in d["groups"].items():
        outputs=dict(srcgroup["results"])
        if name=="all":
            outputs.update(d["checks"]["groups"])
        for view,analysis in outputs.items():
            for kind,r in analysis.items():
                items["effects"].extend(effects(dict(competition=name,sample=view,kind=kind),r))
        for z,section in d["sectors"]["groups"][name].items():
            for kind,r in section.items():
                items["zones"].extend(effects(dict(competition=name,length=int(z[0]),edge=int(z[1]),kind=kind),r))
        for combo,row in srcgroup["table"].items():
            for i,metric in enumerate(LABELS):
                counts=row["bins"].get(metric,[])
                items["timing"].append(dict(competition=name,press=combo[0],support=combo[1],
                    metric=metric,total=row["raw"][0],outcomes=row["raw"][i+1],
                    **{"second"+str(k+1):v for k,v in enumerate(counts)}))
    return {"pressure-"+k+".csv":v for k,v in items.items()}


if __name__=="__main__":
    data=collect()
    print({k:len(v)for k,v in tables(data).items()})

