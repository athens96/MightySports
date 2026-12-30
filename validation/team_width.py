"""Aggregate team counts, signed width/length errors and eligible changes at exactly 5 s."""
from common import OUT,CACHE,load
import score_teams as score

TAG=score.TAG


def all_rows():
    for p in sorted((OUT/TAG).glob("*.json")):
        yield load(p)


def collect():
    rows=list(all_rows())
    refs={r["seq"]:(r["camera"],r["split"])for r in score.frames.source_list()}
    if len(rows)!=38 or refs!={r["key"]:(r["camera"],r["split"])for r in rows}:
        raise ValueError("different evaluation videos")
    training={k:load(CACHE/score.assignment.TAG/(k+".json"))["counts"]for k in score.TYPES}
    groups={}
    for split in score.frames.SPLITS:
        groups[split]={}
        for cam in score.TYPES:
            items=[q for q in rows if q["split"]==split and q["camera"]==cam]
            if not all(q["baseline"]==items[0]["baseline"]for q in items):
                raise ValueError("different frozen prior")
            totals={}
            for code in score.MODES:
                selected=[r for q in items for r in q["series"][code]]
                if len(selected)!=len(items)*score.frames.SECONDS:
                    raise ValueError("missing seconds")
                totals[code]=score.aggregate(selected)
            for field in ("eligible","frames","allSides"):
                if len({v[field]for v in totals.values()})>1:
                    raise ValueError("different evaluation times")
            groups[split][cam]=dict(n=len(items),prior=items[0]["baseline"],scores=totals)
    clips=[]
    for q in rows:
        curves={}
        for k,values in q["series"].items():
            curve=[]
            for i,r in enumerate(values):
                for j,s in enumerate(r["changes"]):
                    if i<score.LAG or s!=score.pair_time(values[i-score.LAG],r)[j]:
                        raise ValueError("wrong lag")
                def pack(v):
                    return None if v is None else [v["n"],round(v["width"],3),round(v["length"],3)]
                curve.append([pack(v)for v in r["truth"]+r["estimate"]])
            curves[k]=curve
        clips.append(dict(key=q["key"],camera=q["camera"],split=q["split"],curves=curves))
    return dict(groups=groups,clips=clips,training=training)


def check_common(data,grid):
    for split,part in data["groups"].items():
        for view,section in part.items():
            for k,d in section["scores"].items():
                group=grid["groups"][split][view]["scores"][score.MODES[k][0]]
                assert d["frames"]==group["samples"]
                for n in ("pred","ref"):
                    assert group["player"][n]==d["location"][n]


def group_rows(data):
    for split,group in data["groups"].items():
        for cam,v in group.items():
            for name,total in v["scores"].items():
                row=dict(split=split,camera=cam,variant=name)
                for field,value in total.items():
                    if field=="errors":
                        for method,a in value.items():
                            for measure,stats in a.items():
                                for metric,t in stats.items():
                                    if metric=="bias"and measure=="center":
                                        continue
                                    row[f"{method}_{measure}_{metric}"]=t
                    elif isinstance(value,dict):
                        row.update({f"{field}_{k}":n for k,n in value.items()})
                    else:
                        row[field]=value
                yield row


def sequence_rows():
    for q in all_rows():
        for key,seq in q["series"].items():
            for time,r in enumerate(seq):
                row=dict(seq=q["key"],camera=q["camera"],split=q["split"],variant=key,
                         sample_s=time+.5,frame0=r["i"],pts_us=r["pts"],**r["link"])
                for side in range(2):
                    for k in ("truth","estimate"):
                        part=r[k][side]
                        for field in ("n","width","length"):
                            row[f"side{side}_{k}_{field}"]=part[field]if part else None
                    errors=r["errors"][side]
                    row[f"side{side}_center_error"]=errors["actual"]["center"]if errors else None
                    delta=next((c for c in r["changes"]if c["side"]==side),None)
                    row[f"side{side}_width_5s"]=delta["delta"]if delta else None
                    row[f"side{side}_estimated_5s"]=delta["estimate"]if delta else None
                yield row


if __name__=="__main__":
    d=collect()
    for s,g in d["groups"].items():
        for c,r in g.items():
            for mode,v in r["scores"].items():
                print(s,c,mode,"joint",[v["joint"][k]for k in ("tp","pred","ref")],v["measured"],v["eligible"],
                      "errs",[[round(v["errors"][k][field]["mae"]or -1,2)for field in score.AXES]
                               for k in ("actual","prior")],v["changes"])

