"""Expose conditional, withheld, onset and sustained results, with leave-one-game-out checks."""
from __future__ import annotations

from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

from common import HERE, OUT, guard, file_hash, load, save
import spacing_input as inp
from spacing_input import require
import spacing_rules as rules

TAG = "spacing-review"
REPORT = OUT/TAG/"review.json"
RELEASES = ("test","valid","train")
GATES = ("now","hold")
PREDICTIONS = tuple(product(inp.METRICS,inp.ARMS,inp.ORDERS))
COMBOS = len(PREDICTIONS)*len(GATES)


def read():
    state = load(OUT/inp.TAG/"all.json")
    require(state["implementation"]==inp.parameters(),"extraction version")
    for part in RELEASES:
        for key in inp.image.pieces("film-"+part):
            for mode in inp.app.MODES:
                require(file_hash(inp.path(mode,key))==state["hashes"][mode][key],"unaltered sample")
                yield inp.read(key,part,mode,state["implementation"],state["device"])


def version():
    return guard(TAG,[Path(__file__),HERE/"BROADCAST_ALERTS.md",HERE/"BROADCAST_ONSETS.md",
                       HERE/"spacing_input.py",HERE/"spacing_rules.py",OUT/inp.TAG/"all.json"])


def cohorts(rows):
    labels = {"all"} | {r["part"]for r in rows} | {"g"+r["game"] for r in rows}
    removed = {"except"+q["game"] for q in rows if q["part"]=="test"}
    return sorted(labels|removed)


def fits(scope,record):
    return (scope in ("all",record["part"],"g"+record["game"]) or
            scope.startswith("except") and record["part"]=="test" and record["game"]!=scope[6:])


def metadata(r):
    return {k:r[k]for k in ("key","mode","game","part")}


def slim(traces):
    return [[[n,None if x is None else round(x,4),None if y is None else round(y,4)]
             for n,x,y in frames] for frames in traces]


def pack(record):
    """Store 2 Hz reference and observations. Thresholds are evaluated before rounding."""
    return dict(**metadata(record),scenes=record["scenes"],orientation=record["orientation"],
        reference=slim(record["reference"]),views={k:slim(v)for k,v in record["views"].items()},
        paths={})


def analyse(source):
    tags = cohorts(source)
    bank = defaultdict(list)
    charts = []
    population = Counter()
    inquiries = defaultdict(Counter)
    trace = []
    clip_rows = []
    for s in source:
        meta = metadata(s)
        output = pack(s)
        charts.append(output)
        anchor = s["orientation"]
        valid = anchor["early"] is not None
        mapping = dict(attempts=anchor["attempts"],linked=int(valid),same=int(anchor["early"]==anchor["audit"]),
                       opposite=int(valid and anchor["early"]!=anchor["audit"]),
                       waiting=anchor["at"]+1 if valid else len(inp.STEPS))
        trace.append(dict(**meta,**mapping,trace=anchor["trace"],confirmed=anchor["at"],
            early=anchor["early"],audit=anchor["audit"],votesH=anchor["votes"][0],votesA=anchor["votes"][1]))
        scopes = [scope for scope in tags if fits(scope,s)]
        for tag in scopes:
            key = (s["mode"],tag)
            population[key]+=1
            inquiries[key].update(mapping)
        for metric,arm,link in PREDICTIONS:
            series = [rules.compare(s,metric,arm,link,t) for t in (0,1)]
            name = "/".join((metric,arm,link))
            require(name not in output["paths"],"unique panel")
            output["paths"][name] = [[ref,both[0][2],both[1][2]]for ref,both in series]
            for j,smooth in enumerate(GATES):
                entries = [case[j] for _,case in series]
                clip_rows.append(dict(**meta,metric=metric,arm=arm,link=link,gate=smooth,
                                      **rules.verify(rules.totals(entries))))
                for tag in scopes:
                    bank[(s["mode"],tag,metric,arm,link,smooth)].extend(entries)
    table = []
    for key,entries in sorted(bank.items()):
        mode,tag,metric,arm,link,smooth = key
        table.append(dict(mode=mode,scope=tag,metric=metric,arm=arm,link=link,gate=smooth,
                 clips=population[mode,tag],**rules.verify(rules.totals(entries))))
    attempts = [dict(mode=k,scope=s,clips=population[k,s],**dict(v))for (k,s),v in sorted(inquiries.items())]
    return dict(groups=table,contacts=attempts,charts=charts,linkage=trace,details=clip_rows)


def code(path):
    return (path["metric"],path["arm"],path["link"],path["gate"])


def coverage(data):
    charts = data["charts"]
    seen = {(t["key"],t["mode"]):t for t in charts}
    require(len(charts)==len(seen) and {r["mode"]for r in charts}==set(inp.app.MODES),"mode completeness")
    for key in {r["key"]for r in charts}:
        a,b = [seen[key,k]for k in inp.app.MODES]
        require((a["game"],a["part"],a["reference"])==(b["game"],b["part"],b["reference"]),"paired reference")
    tags = cohorts(charts)
    expected = set(product(inp.app.MODES,tags))
    mapping = {(r["mode"],r["scope"]):r for r in data["contacts"]}
    require(len(mapping)==len(data["contacts"]) and set(mapping)==expected,"mapping coverage")
    for k,summary in mapping.items():
        count = sum(u["mode"]==k[0] and fits(k[1],u) for u in charts)
        require(count==summary["clips"] and summary["same"]+summary["opposite"]==summary["linked"]<=count
                and summary["waiting"]>=summary["linked"] and 0<=summary["attempts"]<=10*count,
                "early attempts")
    details = defaultdict(dict)
    for r in data["details"]:
        rules.verify(r)
        idx = (r["key"],r["mode"])
        require(code(r) not in details[idx] and r["samples"]==120,"clip count")
        details[idx][code(r)] = r
    require(set(details)==set(seen) and all(len(z)==COMBOS for z in details.values()),"trial coverage")
    diagnostics = set()
    for q in data["groups"]:
        k = q["mode"],q["scope"]
        choice = code(q)
        require(k in mapping and (k,choice) not in diagnostics,"unexpected duplicate setting")
        diagnostics.add((k,choice))
        refs = [details[idx][choice]for idx,r in seen.items() if idx[1]==k[0] and fits(k[1],r)]
        require(len(refs)==q["clips"]==mapping[k]["clips"] and q["samples"]==q["clips"]*120,"group count")
        for z in ("falseStart","trueStart","openStart","episodes","found","initiated","carried","prompt",
                  "normal","active","unknown","alerts","wrong","correct","withheld","lost","delaySteps"):
            require(sum(j[z]for j in refs)==q[z],"unequal group "+z)
        rules.verify(q)
    require(len(diagnostics)==len(mapping)*COMBOS,"incomplete conditions")
    require(len(data["linkage"])==len(seen),"orientation history")
    return data



def strings(d):
    for q in d["charts"]:
        edges = "".join("1" if not i or v!=q["scenes"][i-1] else "0" for i,v in enumerate(q["scenes"]))
        for tag,teams in q["paths"].items():
            metric,arm,link = tag.split("/")
            for k,values in enumerate(teams):
                ref,now,hold = values
                yield dict(**metadata(q),metric=metric,arm=arm,link=link,team=k,reference=ref,now=now,
                           hold=hold,cuts=edges)


def csv_files(d):
    return {"spacing-matches.csv":d["groups"],"spacing-checks.csv":d["contacts"],
            "spacing-links.csv":d["linkage"],"spacing-clips.csv":d["details"],
            "spacing-windows.csv":list(strings(d))}


def compact(d):
    return {k:d[k]for k in ("groups","contacts","charts")}


def collect():
    doc = load(REPORT)
    require(doc["stamp"]==version(),"same spacing analysis")
    return coverage(doc["data"])


def main():
    stamp = version()
    source = list(read())
    values = Counter(r["part"] for r in source)
    require(values=={k:2*v for k,v in inp.src.SPLITS.items()},"all parts")
    data = coverage(analyse(source))
    require(stamp==version() and len(data["charts"])==328,"full spacing set")
    save(REPORT,dict(stamp=stamp,data=data))
    print({k:len(v)for k,v in csv_files(collect()).items()})
    for row in data["groups"]:
        if row["scope"]=="test" and row["link"]=="early":
            print(*[row[k]for k in ("mode","metric","arm","gate","episodes","found","initiated",
                                    "trueStart","falseStart","openStart")])


if __name__=="__main__":
    main()

