"""Keep episode overlap and identity-linked tactical evidence as different denominators."""
from __future__ import annotations

from collections import Counter

import numpy as np

import action_score as action
import phase_overlap as check
from common import OUT,load,rates,ratio,summarize

ACTION_CELLS=("skill-10-observed","skill-10-all","skill-5-observed","skill-5-all")
TRUE_PHASES=sum((["attack."+k,"defend."+v]for k,v in check.EXPECT.items()),[])+["gap"]


def files(tag):
    a=[load(f)for f in sorted((OUT/tag).glob("*.json"))]
    assert len(a)==len({s["key"]for s in a})==20
    return a


def pooled(rows):
    c=Counter()
    for row in rows:
        c.update(row)
    return dict(c)


def stack(rows):
    assert len(rows)==20
    # All observations of one match enter a resample together.
    d=np.array([[q["tp"],q["pred"],q["ref"]]for q in rows],dtype=int)
    draws=np.random.default_rng(34071).integers(0,len(d),size=(10_000,len(d)))
    total=d[draws].sum(axis=1)
    def interval(k):
        present=total[:,k]>0
        if not present.any():
            return None
        return np.quantile(total[present,0]/total[present,k],[.025,.975]).round(7).tolist()
    return dict(**summarize(rows),gamesWithOutput=int(np.sum(d[:,1]>0)),gamesWithHit=int(np.sum(d[:,0]>0)),
                byMatch=interval(2))


def combine(styles):
    data=files(check.TAG)
    types=pooled(d["types"]for d in data)
    assert sum(types.values())==sum(d["intervals"]for d in data)==8834
    groups={}
    for cell in check.ARMS:
        a=[d["arms"][cell]for d in data]
        leads=sum(q["seconds"]for q in a)
        assert leads==styles["total"][cell+"OnlyLead"]
        matrix={k:pooled(q["matrix"][k]for q in a)for k in a[0]["matrix"]}
        assert all(set(d)<=set(TRUE_PHASES)for d in matrix.values())
        assert sum(sum(m.values())for m in matrix.values())==sum(z["n"]for z in a)
        results={}
        for key in check.KINDS:
            r=[q["results"][key]for q in a]
            cut={mode:stack([q["stats"][mode]for q in r])for mode in check.TIMINGS}
            entries=[row for q in r for row in q["phases"]]
            assert len(entries)==cut["inside"]["ref"]
            first=[(e["inside"]-e["start"])/10 for e in entries if "inside"in e]
            counts=pooled(q["conditions"]for q in r)
            sub={}
            for label in sorted({q["phase"]for q in entries}):
                selected=[e for e in entries if e["phase"]==label]
                sub[label]=dict(n=len(selected),inside=sum("inside"in e for e in selected),
                                plus3=sum("plus3"in e for e in selected))
            assert sum(matrix[key].values())==cut["inside"]["pred"]
            results[key]=dict(stats=cut,groups=sub,conditions=counts,
                           first=round(float(np.median(first)),3)if first else None,
                           games=[dict(key=d["key"],**q["stats"]["inside"],plus3=q["stats"]["plus3"]["tp"])
                                  for d,q in zip(data,r,strict=True)])
        groups[cell]=dict(episodes=sum(q["n"]for q in a),seconds=leads,results=results,matrix=matrix)
    assert sum(r["stats"]["inside"]["ref"]for r in groups["seen"]["results"].values())==6672
    return dict(n=sum(types.values()),types=types,cells=groups,names={d["key"]:d["title"]for d in data})


def matrix_rows():
    for d in files(check.TAG):
        for arm,z in d["arms"].items():
            for kind,m in z["matrix"].items():
                out=dict(game=d["key"],source=arm,style=kind,episodes=sum(m.values()))
                out.update({k:m.get(k,0)for k in TRUE_PHASES})
                q=z["results"].get(kind)
                if q:
                    for mode,cell in q["stats"].items():
                        for field in ("tp","pred","ref"):
                            out[mode+"_"+field]=cell[field]
                yield out


def phase_rows():
    for d in files(check.TAG):
        for k in check.KINDS:
            arms=[d["arms"][arm]["results"][k]["phases"]for arm in check.ARMS]
            for a,b in zip(*arms,strict=True):
                assert all(a[x]==b[x]for x in ("index","phase","scene","side","start","end"))
                out=dict(game=d["key"],phase=a["index"],external=a["phase"],style=k,half=a["scene"],
                         team=a["side"],begin=a["start"]/10,stop_exclusive=a["end"]/10)
                for key,cell in zip(check.ARMS,(a,b),strict=True):
                    out.update({key+"_"+name:cell[name]/10 if name in cell else None for name in check.TIMINGS})
                yield out


def action_set():
    groups={}
    expected={};openings=None
    for cell in ACTION_CELLS:
        data=files(action.TAG+"/"+cell)
        assert all(q["tag"]==cell for q in data)
        counts=pooled(q["opening"]["types"]for q in data)
        assert counts==dict(absent=188,later=26,successful=156,unsuccessful=287,offside=13,clearance=7)
        values={k:sum(d[k]for d in data)for k in ("full","ready","located","detected","both","cut","clocks")}
        assert values["full"]==13449 and values["ready"]==12450
        opening=dict(types=counts,ready=sum(d["opening"]["ready"]for d in data),
                     located=sum(d["opening"]["located"]for d in data),
                     steps=pooled(d["opening"]["steps"]for d in data))
        groups[cell]=dict(**values,opening=opening,types={})
        for k in action.GROUPS:
            steps=pooled(q["steps"][k]for q in data)
            assert steps["reference"]==expected.setdefault(k,steps["reference"])
            output=pooled(q["outputs"][k]for q in data)
            measures={level:stack([rates(q["steps"][k][level],q["outputs"][k][level],q["steps"][k]["reference"])
                                   for q in data])for level in action.INDEX}
            assert all(q["ref"]==steps["reference"]for q in measures.values())
            groups[cell]["types"][k]=dict(steps=steps,outputs=output,measures=measures)
        value=(values["located"],opening["ready"],opening["located"],opening["steps"]["reference"])
        if openings is None:
            openings=value
        assert openings==value
    return groups


def action_rows():
    for tag in ACTION_CELLS:
        for q in files(action.TAG+"/"+tag):
            for k in action.GROUPS:
                row=dict(tag=tag,game=q["key"],kind=k,**q["steps"][k])
                row.update({"display_"+k:v for k,v in q["outputs"][k].items()})
                if k=="direct":
                    row.update({k:q[k]for k in ("full","ready","located","detected","both","cut","clocks")})
                    row.update({"phase_"+name:q["opening"]["types"].get(name,0)for name in
                               ("absent","later","successful","unsuccessful","offside","clearance")})
                    row.update(opening_ready=q["opening"]["ready"],opening_located=q["opening"]["located"])
                    row.update({"opening_"+k:v for k,v in q["opening"]["steps"].items()})
                yield row


def long_rows():
    for tag in ACTION_CELLS:
        for q in files(action.TAG+"/"+tag):
            for event in q["examples"]:
                if event["kind"]=="direct":
                    row=dict(tag=tag,game=q["key"],**event)
                    row.update(row.pop("state"))
                    yield row
