"""Compare spectator tactics against five related SkillCorner supplier phases.

Checks match *when* and *for which team* the viewer could see each label.
These phases are related operational definitions, not labels of coaching intent.
All prediction files are closed before reading the external phase annotations.
"""
import argparse
from bisect import bisect_right
from collections import Counter, defaultdict
import json
import math
from pathlib import Path

from common import file_hash, load
from feeds import BASE, SKILL
import phase_overlap as phases
from watch_long import long_passes


def calls(rows,limit,field="styles"):
    result=[]
    for row in rows:
        observed,t = row["observed"],row["t"]
        if not (math.isfinite(observed) and math.isfinite(t) and 0<=observed<=t+1e-6):
            raise ValueError("invalid timing")
        names=row[field][:limit]
        if len(set(names))!=len(names):
            raise ValueError("duplicate style")
        pairs=[(row["side"],name) for name in names]
        opponent=row.get("opposite")
        if opponent:
            if opponent["side"]!=phases.OTHER.get(row["side"]):
                raise ValueError("invalid opposing team")
            pairs.append((opponent["side"],opponent["kind"]))
        for side,name in pairs:
            if name not in phases.KINDS:
                continue
            if side not in phases.OTHER:
                raise ValueError("unknown team")
            result.append(dict(scene=row["scene"],side=side,kind=name,t=round(observed*10),screen=round(t*10)))
    return result


def score(labels,items):
    report={kind:Counter() for kind in phases.KINDS}
    ticks=[v["start"] for v in labels]
    if any(t>=u for t,u in zip(ticks,ticks[1:])):
        raise ValueError("ambiguous provider phase")
    for row in labels:
        if row["kind"] in report:
            report[row["kind"]]["reference"]+=1
    covered=defaultdict(set)
    for item in items:
        kind=item["kind"]
        c=report[kind]
        c["shown"]+=1
        for stamp,name in ((item["t"],"inside"),(item["screen"],"screen")):
            i=bisect_right(ticks,stamp)-1
            if i<0 or labels[i]["end"]<=stamp or labels[i]["scene"]!=item["scene"]:
                if name=="inside":
                    c["no_label"]+=1
                continue
            label=labels[i]
            same=label["side"]==item["side"] and label["kind"]==kind
            if same:
                c[name]+=1
            if name!="inside":
                continue
            if same:
                covered[kind].add(label["index"])
            attacking=kind in ("direct","counter")
            if (label["owner"]==item["side"])!=attacking:
                c["opposite"]+=1
            key="attack."+label["phase"] if label["owner"]==item["side"] else "defend."+phases.EXPECT[label["phase"]]
            c[key]+=1
    for kind,indices in covered.items():
        report[kind]["paired"]=len(indices)
    return report


def review(work):
    summary=load(work/"summary.json")
    report=[]
    totals=defaultdict(lambda:defaultdict(Counter))
    names=defaultdict(Counter)
    distances=defaultdict(Counter)
    for game in summary["games"]:
        meta=load(BASE/(game["key"]+".json"))
        if meta["source"]!="skill":
            continue
        key=meta["key"]
        arm="observed" if game["visible"] else "all"
        path=work/f"{key}-{summary['rate']}-{arm}.json"
        data=load(path)
        if data["stamp"]!=game["stamp"] or data["stamp"]["engine"]!=summary["engine"] or data["summary"]["invalid"]:
            raise ValueError("invalid or inconsistent run")
        if summary["rate"]!=10 or meta["rate"]!=10:
            raise ValueError("this comparison requires a ten hertz source")
        refs=phases.labels(key,meta)
        by={}
        distances[arm].update(long_passes(meta,game["visible"],data,refs))
        for label,group,field in (("hud","rows","tags"),("why","rows","styles"),("desk","desk","styles")):
            items=calls(data[group],2 if group=="rows" and field=="tags" else 3,field)
            row=score(refs,items)
            by[label]=row
            for kind,stats in row.items():
                totals[f"{arm}-{label}"][kind].update(stats)
            for sample in data[group]:
                names[f"{arm}-{label}"].update(sample[field])
                if sample.get("opposite"):
                    names[f"{arm}-{label}"]["opponent."+sample["opposite"]["kind"]]+=1
        report.append(dict(key=key,team=data["focus"],arm=arm,values=by,
            evidence=file_hash(path),reference=file_hash(SKILL/f"{key}_phases_of_play.csv")))
    if not report:
        raise ValueError("no SkillCorner observations")
    for arm, counts in distances.items():
        if counts["shown"] != totals[arm+"-hud"]["direct"]["shown"]:
            raise ValueError("different long pass count")
    return dict(engine=summary["engine"],results=report,totals=totals,names=names,longPass=distances)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input",type=Path,help="watch_passes.py로 완성된 결과 폴더")
    parser.add_argument("output",type=Path)
    args=parser.parse_args()
    out=review(args.input)
    with args.output.open("x",encoding="utf8")as fp:
        json.dump(out,fp,ensure_ascii=False,allow_nan=False)
    print(len(out["results"]),"trials")
    for collection,row in sorted(out["totals"].items()):
        print(collection,[(k,*(c[v] for v in ("inside","shown","paired","reference")))for k,c in row.items()])
