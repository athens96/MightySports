"""Assemble independent temporal checks and small program-output replays."""
from __future__ import annotations

from collections import Counter
from itertools import combinations
from common import OUT,load,rates
from score_teams import describe
from score_athlete import TAG,DURATIONS,MEASURES,track,frames,HZ,N

ARMS=track.ARMS


def aggregate(rows):
    scores={}
    for mode in ARMS:
        group=[v["scores"][mode]for v in rows]
        z=[f for q in group for f in q["frames"]]
        if len(z)!=len(rows)*N:
            raise ValueError("unexpected timeline length")
        totals=Counter()
        for q in group:
            totals.update(q["counts"])
        part={}
        for h in map(str,DURATIONS):
            acc=Counter()
            for f in group:
                acc.update(f["windows"][h])
            part[h]=dict(acc)
        labels=sum(b is not None for r in z for b in r["truth"])
        each=[e for r in z for e in r["errors"]if e is not None]
        shared=[e for r in z for e,used in zip(r["errors"],r["shared"],strict=True)if used]
        def metrics(group):
            return {k:describe([s[j]for s in group])for j,k in enumerate(MEASURES)}
        changes=[e for q in z for e in q["changes"]]
        changes=dict(n=len(changes),usable=sum(k["estimate"]is not None for k in changes),
                     hit=sum(k["correct"]for k in changes))
        counts=Counter(a["n"]for q in z for a,b in zip(q["estimate"],q["truth"])if a and b)
        if len(each)!=sum(counts.values()):
            raise ValueError("team count differs")
        points=rates(totals["tp"],totals["pred"],totals["ref"])
        identity=rates(totals["id"],totals["pred"],totals["ref"])
        scores[mode]=dict(n=len(z),counts=dict(totals),point=points,identity=identity,intervals=part,
            eligible=labels,available=len(each),all=metrics(each),common=len(shared),paired=metrics(shared),
            change=changes,eleven=counts[11],excess=sum(v for k,v in counts.items()if k>11))
    if len({s["common"] for s in scores.values()})!=1:
        raise ValueError("different common frames")
    pairs=[]
    for a,b in combinations(ARMS,2):
        for h in map(str,DURATIONS):
            groups=[q["comparison"][a+"_"+b][h]for q in rows]
            count={k:sum(r[k]for r in groups)for k in ("both","first","second")}
            deltas=[v["second"]-v["first"] for v in groups]
            if (scores[a]["intervals"][h]["full"]!=count["both"]+count["first"] or
                scores[b]["intervals"][h]["full"]!=count["both"]+count["second"]):
                raise ValueError("unpaired IDs")
            pairs.append(dict(a=a,b=b,seconds=h,more=sum(d>0 for d in deltas),fewer=sum(d<0 for d in deltas),
                              tied=deltas.count(0),**count))
    return dict(clips=len(rows),scores=scores,pairs=pairs)


def scene(item):
    # Only the local classifier's output coordinates and derived match flags. No source images.
    source=load(track.path(dict(seq=item["key"])))["records"]
    scores=item["scores"]
    cases={}
    for k in ARMS:
        display=[]
        for q,hits,row,tp in zip(source,item["panels"][k],scores[k]["frames"],scores[k]["detected"],strict=True):
            people=[]
            for p,hit in zip(q[k],hits,strict=True):
                i,team,x,y,extra=p
                people.append([i,team,round(x,2),round(y,2),extra,hit])
            if sum(hits)!=tp or len({p[0]for p in people})!=len(people):
                raise ValueError("incorrect display")
            display.append(dict(people=people,errors=[None if not e else [round(x,2)for x in e]for e in row["errors"]]))
        cases[k]=display
    return dict(key=item["key"],pts=[q["pts"]for q in source],modes=cases)


def all_rows():
    return [load(f)for f in sorted((OUT/TAG).glob("*.json"))]


def collect():
    rows=all_rows()
    if len(rows)!=38 or {q["key"]for q in rows}!={q["seq"]for q in frames.source_list()}:
        raise ValueError("incomplete sequence")
    sections={}
    for split in frames.SPLITS:
        subset=[q for q in rows if q["split"]==split]
        assert len(subset)==19
        group={}
        for cam in track.video.trained.VIEWS:
            part=[q for q in subset if q["camera"]==cam]
            if sum(bool(q["panels"])for q in part)!=1 or not part[0]["panels"]:
                raise ValueError("display must be first clip")
            group[cam]=dict(**aggregate(part),sample=scene(part[0]))
        sections[split]=group
    return dict(groups=sections)


def metrics():
    for item in all_rows():
        data=aggregate([item])
        for mode,v in data["scores"].items():
            row=dict(key=item["key"],camera=item["camera"],split=item["split"],mode=mode,**v["counts"])
            for k in ("eligible","available","eleven","excess","common"):
                row[k]=v[k]
            for k in ("point","identity","change"):
                row.update({k+"_"+n:x for n,x in v[k].items()})
            for method in ("all","paired"):
                for dimension,summary in v[method].items():
                    for k,x in summary.items():
                        if k=="bias"and dimension=="center":
                            continue
                        row[method+"_"+dimension+"_"+k]=x
            yield row


def durations():
    for item in all_rows():
        data=aggregate([item])
        for pair in data["pairs"]:
            h=pair["seconds"]
            row=dict(key=item["key"],camera=item["camera"],split=item["split"],
                     **{k:pair[k] for k in ("a","b","seconds","first","second","both")})
            for label in ("a","b"):
                w=data["scores"][pair[label]]["intervals"][h]
                row.update({label+"_"+k:x for k,x in w.items()})
            yield row


if __name__=="__main__":
    for split,views in collect()["groups"].items():
        for cam,v in views.items():
            print(split,cam,v["clips"])
            for k,s in v["scores"].items():
                print(k,[s["identity"]["f1"],s["point"]["f1"]],s["intervals"]["5"],
                      [s["counts"][q]for q in ("projectedHits","projected")],
                      s["available"],s["common"],[round(s["paired"][a]["mae"],3)for a in MEASURES],s["change"])

