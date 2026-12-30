"""Summaries and export rows for screen contact and the separate trajectory experiment."""
from __future__ import annotations

from collections import Counter
from itertools import chain

from common import OUT,load
from tennis_contact import TAG,CONTROLS,pooled,stamp
from tennis_events import KINDS,GATES,REMOVE


def counts(rows):
    s=Counter()
    for v in rows:
        s.update(v)
    return dict(s)


def total(rows):
    return dict(**pooled(rows),**{k:sum(r[k] for r in rows)
                    for k in ("hitAtBounce","bounceAtHit","spurious","ignored")})


def directory():
    d=load(OUT/TAG/"evaluation.json")
    assert d["version"]==stamp()
    return d


def season(rows):
    out=dict(files=len(rows),n=sum(r["n"]for r in rows),detected=sum(r["detected"] for r in rows),
             fmt=counts(r["fmt"] for r in rows),counts=counts(r["labels"]for r in rows),
             irregular=sum(r["runs"]>1 for r in rows),unordered=sum(r["unordered"]for r in rows),
             isolated=sum(r["isolated"]for r in rows),runs=sum(r["runs"]for r in rows))
    if all("uniform" in r for r in rows):
        for m in ("uniform","redacted"):
            cards=[r[m]for r in rows]
            out[m]=dict(**total([s["scores"]for s in cards]),blocks=sum(r["n"]for r in cards),
                        checks=sum(r["tested"] for r in cards),possible=counts(r["possible"]for r in cards))
    return out


def verify_clip(item):
    refs=item["reference"]
    assert item["events"]==len(refs)
    for mode in CONTROLS:
        calls=item["calls"][mode]
        linked={q["link"]:q for q in calls if q["link"] is not None}
        assert len(linked)==sum(r["link"]is not None for r in calls)
        assert all((x["known"]-x["frame"])==item["delay"] and
                   (x["link"]is None or abs(refs[x["link"]]["index"]-x["frame"])<=item["radius"]) for x in calls)
        for view in ("raw","rally"):
            q=item["scores"][mode][view]
            eligible={i:r for i,r in enumerate(refs)if view=="raw" or r["tag"]not in REMOVE}
            allowed=[x for x in calls if x["link"] is None or x["link"] in eligible]
            assert len(calls)-len(allowed)==q["ignored"]
            for label in KINDS:
                n=sum(r["kind"]==label for r in eligible.values())
                successes=sum(x["label"]==label and x["link"]is not None and
                           refs[x["link"]]["kind"]==label for x in allowed)
                positives=sum(x["label"]==label for x in allowed)
                assert (successes,positives,n)==tuple(q[label][k] for k in ("tp","pred","ref"))
                assert all(s[view][label]["n"]==n for s in item["view"].values())
    for entry in refs:
        assert 0<=entry["at"]<=entry["best"]<=5
        assert entry["retained"]==(entry["tag"] not in REMOVE)


def cameras(rows):
    for q in rows:
        verify_clip(q)
    flags={}
    for key in rows[0]["view"]:
        values=[r["view"][key] for r in rows]
        flags[key]={k:sum(v[k]for v in values)for k in ("visible","reach","window")}
        for view in ("rally","zero","raw"):
            flags[key][view]={k:counts(v[view][k] for v in values)for k in KINDS}
            for part in flags[key][view].values():
                z=[part[k]for k in ("n",*GATES)]
                assert z==sorted(z,reverse=True)
    return dict(n=sum(t["n"]for t in rows),clips=len(rows),events=sum(t["events"]for t in rows),
                detected=sum(t["detected"]for t in rows),app=flags,
                results={k:{v:total([z["scores"][k][v] for z in rows]) for v in ("raw","rally")}for k in CONTROLS},
                records=rows)


def collect():
    src=directory()
    series=src["paris"]
    rows=list(chain.from_iterable(series.values()))
    assert all(a["end"]<b["start"] for a,b in zip(rows,rows[1:]))
    all_data=season(rows)
    assert (all_data["n"],all_data["files"],all_data["irregular"],all_data["unordered"])==(177341,313,25,26)
    assert all_data["counts"]==dict(H=1600,B=1446)
    assert all_data["fmt"]==dict(eventDecimal=3046,otherAbsent=63668,otherInt=110627)
    ext={k:cameras(v) for k,v in src["external"].items()}
    assert sum(m["events"]for m in ext.values())==345
    assert all(q["clips"]==4 for q in ext.values())
    return dict(paris={**{k:season(s)for k,s in series.items()},"all":all_data},external=ext,
                thresholds=src["tuning"],fit=src["train"])


def spread(row,prefix,counts):
    for k,v in counts.items():
        if not isinstance(v,dict):
            row[prefix+"_"+k]=v
        else:
            spread(row,prefix+"_"+k,v)


def points():
    for split,rows in directory()["paris"].items():
        for value in rows:
            out=dict(split=split,point=value["key"],frames=value["n"],visible=value["detected"],
                     reordered=value["unordered"],segments=value["runs"],isolated_events=value["isolated"],
                     hits=value["labels"]["H"],bounces=value["labels"]["B"])
            for group in ("uniform","redacted"):
                if group in value:
                    spread(out,group,value[group])
            yield out


def episodes(bundle):
    for split,part in bundle["external"].items():
        for r in part["records"]:
            for mode in CONTROLS:
                calls=r["calls"][mode]
                lookup={c["link"]:c for c in calls if c["link"] is not None}
                def row(event,call):
                    kept=event is None or event["retained"]
                    if not kept:
                        verdict="excluded"
                    elif event is None:
                        verdict="extra"
                    elif not call:
                        verdict="miss"
                    else:
                        verdict="matched"if event["kind"]==call["label"]else"swapped"
                    a,b=event or {},call or {}
                    return dict(split=split,clip=r["key"],policy_version=r["policy"],fps=r["fps"],
                         tolerance=r["radius"],setting=mode,frame=a.get("index"),kind=a.get("kind"),tag=a.get("tag"),
                         stage_at_frame=a.get("at"),stage_in_window=a.get("best"),out_frame=b.get("frame"),
                         out_kind=b.get("label"),known=b.get("known"),rally_outcome=verdict)
                for j,q in enumerate(r["reference"]):
                    yield row(q,lookup.get(j))
                for q in calls:
                    if q["link"]is None:
                        yield row(None,q)


def by_clip(bundle):
    for split,part in bundle["external"].items():
        for r in part["records"]:
            for name in ("full","low","fifteen","ten","five"):
                out=dict(split=split,clip=r["key"],frames=r["n"],fps=r["fps"],mode=name,
                         tolerance=r["radius"],marked=r["marked"],usable=r["detected"])
                spread(out,"stages",r["view"][name])
                yield out


if __name__=="__main__":
    data=collect()
    print("CSV",len(list(points())),len(list(by_clip(data))),len(list(episodes(data))))
    print({k:(v["events"],v["n"],v["detected"])for k,v in data["external"].items()})
    print(data["paris"]["test"])

