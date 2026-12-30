"""Compare ranking, confidence and consecutive detections on the exact same timestamps."""
from itertools import groupby
from collections import Counter

from common import OUT,load,summarize
import score_orb as scored
import orb_train as model

TAG=scored.TAG
ARMS=scored.ARMS
PAIRS=(("app","motionT"),("solo","more"),("more","motion"),("motion","motionT"))


def all_records():
    for p in sorted((OUT/TAG).glob("*.json")):
        d=load(p)
        if d["key"]!=p.stem or len(d["moments"])!=180:
            raise ValueError("changed clip")
        for k in ARMS:
            sample=d["results"][k]
            truth=scored.summary(d["moments"],k)
            if any(sample[name]!=v for name,v in truth.items()):
                raise ValueError("frame metrics changed")
            if k in model.MODES:
                if sum(r[k]["best5"] is True for r in d["moments"])!=sample["best5"]:
                    raise ValueError("top-five changed")
        yield d


def aggregate(clips,arm):
    q=[r["results"][arm]for r in clips]
    if not q:
        raise ValueError("no samples")
    keys=("n","near","outside","unknown")
    if arm in model.MODES:
        keys+=("best5","covered","candidates")
    totals={k:sum(z[k] for z in q) for k in keys}
    totals.update(summarize(q))
    if totals["n"]!=totals["unknown"]+totals["ref"] or totals["outside"]>totals["unknown"]:
        raise ValueError("wrong coverage")
    totals["longest"]=max(v["longest"] for v in q)
    totals["windows"]={d:[sum(z["windows"][d][j] for z in q) for j in (0,1)]for d in ("2","6","18")}
    return totals


def paired(clips,x,y):
    flags=Counter()
    gain=[]
    for r in clips:
        a,b=(r["results"][method]["code"]for method in (x,y))
        gain.append(b.count("T")-a.count("T"))
        for m,n in zip(a,b,strict=True):
            if (m in "DN")!=(n in "DN"):
                raise ValueError("unpaired moments")
            if m not in "DN":
                flags[(m=="T",n=="T")]+=1
    return dict(a=x,b=y,both=flags[True,True],first=flags[True,False],second=flags[False,True],
                neither=flags[False,False],better=sum(v>0 for v in gain),
                worse=sum(v<0 for v in gain),equal=gain.count(0))


def compare(clips):
    q={k:aggregate(clips,k) for k in ARMS}
    changes=[]
    for a,b in PAIRS:
        c=paired(clips,a,b)
        if (c["both"]+c["first"]!=q[a]["tp"] or c["both"]+c["second"]!=q[b]["tp"]
            or c["both"]+c["first"]+c["second"]+c["neither"]!=q[a]["ref"]):
            raise ValueError("mismatched outcomes")
        changes.append(c)
    return dict(n=len(clips),scores=q,paired=changes)


def collect():
    clips=list(all_records())
    available={(r["camera"],r["part"])for r in clips}
    targets={(r["camera"],model.source.group(r)) for cam in model.CAMERAS for r in model.rows(cam,scored.SPLITS)}
    if len(clips)!=44 or available!=targets:
        raise ValueError("incomplete cases")
    groups={}
    for cam in model.CAMERAS:
        fits=load(model.info_file(cam))
        g={}
        for s in scored.SPLITS:
            selected=[c for c in clips if c["camera"]==cam and c["part"]==s]
            if [c["key"] for c in selected]!=sorted(v["seq"] for v in model.rows(cam,[s])):
                raise ValueError("clip membership")
            g[s]=compare(selected)
            for k,ref in fits["selection"].items():
                if any(c["selected"][k]!=ref["minimum"]for c in selected):
                    raise ValueError("threshold differs")
                if s=="tune"and any(g[s]["scores"][k+"T"][j]!=ref[j]for j in ("tp","pred","ref","f1")):
                    raise ValueError("different tuning")
        groups[cam]=dict(parts=g,chosen=fits["selection"],exposed=fits["marked"],possible=fits["possible"])
    small=[dict(key=r["key"],camera=r["camera"],part=r["part"],codes={k:q["code"] for k,q in r["results"].items()}) for r in clips]
    return dict(groups=groups,clips=small)


def csv_rows():
    for d in all_records():
        for k in ARMS:
            q=d["results"][k]
            yield dict(camera=d["camera"],part=d["part"],clip=d["key"],method=k,
                       min_votes=d["selected"][k[:-1]] if k.endswith("T")else None,
                       **{j:q.get(j)for j in ("n","tp","pred","ref","fp","fn","precision","recall","f1","near",
                                              "unknown","outside","candidates","best5","covered","longest")},
                       **{f"samples_{count}_{name}":v[i] for count,v in q["windows"].items()
                          for i,name in enumerate(("correct","marked"))})


def times():
    for d in all_records():
        for j,m in enumerate(d["moments"]):
            row=dict(clip=d["key"],part=d["part"],camera=d["camera"],sample=j,pts_us=m["pts"],frame=m["i"])
            for k in ARMS:
                row[k]=m[k]["code"]
                if k in model.MODES:
                    row[k+"_votes"]=m[k]["votes"]
                    row[k+"_top5"]=m[k]["best5"]
                    row[k+"_covered"]=m[k]["covered"]
            yield row


if __name__=="__main__":
    data=collect()
    print("exports",len(list(csv_rows())),len(list(times())))
    for cam,d in data["groups"].items():
        for part,r in d["parts"].items():
            print(cam,part,r["n"])
            for arm,q in r["scores"].items():
                print(arm,q["tp"],q["pred"],q["ref"],q.get("covered"),q.get("best5"),q["windows"]["6"],q["outside"],q["unknown"])

