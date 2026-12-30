"""Separate front-end JPEG effects, candidate generation, selection and reference offsets."""
from __future__ import annotations

from collections import Counter
from math import hypot
from pathlib import Path

import numpy as np

from common import OUT, RAW, STUDIO, HERE, guard, file_hash, load, save, rates
from racket_codec import TEST, SAMPLE, QUALITIES, metadata, require
import racket_codec as codec
from tools.racket_audit import labels, compare

TAG = "racket-codec-score"
REPORT = OUT/TAG/"all.json"
REPS = 10_000
POSITIVES = (241,378)


def gap_runs(indicators):
    """Only interior gaps count and visible sequences may end on either side."""
    size = None
    bins = Counter()
    for displayed in indicators:
        if displayed:
            if size:
                bins[min(3,size)] += 1
            size = 0
        elif size is not None:
            size += 1
    return dict(gap1=bins[1],gap2=bins[2],longer=bins[3])


def near(label,obs):
    visible,x,y = label
    def delta(u,v):
        return hypot(u*1920-x,v*1080-y) if visible else float("inf")
    called = obs["ball"]
    err = delta(called["u"],called["v"]) if called else float("inf")
    options = [source for u,v,source in obs["candidates"] if delta(u,v)<=12]
    return dict(hit=err<=12,tight=err<=6,wide=err<=24,offer=bool(options),net="tennis" in options,
                motion="motion" in options,reported=bool(called),visible=bool(visible))


def positives(labels_by_t,stream):
    return {j:near(z,stream[j])for j,z in sorted(labels_by_t.items())}


def measure(config,truth,stream):
    cases = list(positives(truth,stream).values())
    refs = sum(c["visible"] for c in cases)
    proposals = sum(c["offer"] for c in cases)
    y = sum(c["hit"]for c in cases)
    output = sum(c["reported"] for c in cases)
    info = dict(frames=len(stream),labels=len(cases),display=sum(bool(r["ball"])for r in stream),
        off=len(cases)-refs,spurious=sum(q["reported"]and not q["visible"] for q in cases),
        missed=sum(q["visible"]and not q["reported"]for q in cases),
        far=sum(q["visible"]and q["reported"]and not q["hit"]for q in cases),
        offered=proposals,net=sum(c["net"]for c in cases),motion=sum(c["motion"]for c in cases),
        both=sum(q["net"] and q["motion"] for q in cases),payload=sum(r["payload"]for r in stream),
        tight=sum(q["tight"]for q in cases),wide=sum(q["wide"]for q in cases),
        **gap_runs(r["ball"]for r in stream),tp=y,pred=output,ref=refs)
    check = compare(dict(sport="tennis",fps=config["fps"],frames=stream),truth,12)
    require((len(cases),refs,y,output,info["spurious"])==
            tuple(check[k]for k in ("covered","visible","hits","detected","hiddenCalls")),
            "original application scorer")
    require(all(not c["hit"] or c["offer"]for c in cases),"only existing proposals can be selected")
    verify_metric(info)
    return info


def verify_metric(q):
    require(q["tp"]+q["far"]+q["spurious"]==q["pred"] and q["tp"]+q["far"]+q["missed"]==q["ref"]
            and 0<=q["spurious"]<=q["off"] and q["off"]+q["ref"]==q["labels"]<=q["frames"]
            and q["pred"]<=q["display"]<=q["frames"] and
            0<=q["tight"]<=q["tp"]<=q["wide"]<=min(q["ref"],q["pred"]) and
            q["tp"]<=q["offered"]<=q["ref"] and 0<=q["both"]<=min(q["net"],q["motion"]) and
            q["net"]+q["motion"]-q["both"]<=q["offered"],"observation accounting")


def stability(a,b):
    c = Counter()
    for left,right in zip(a,b,strict=True):
        u,v = left["ball"],right["ball"]
        c["status"] += int(left["status"]!=right["status"])
        if u and v:
            gap = hypot(1920*(u["u"]-v["u"]),1080*(u["v"]-v["v"]))
            c["together" if gap<=12 else "apart"]+=1
        else:
            c["left" if u else "right" if v else "absent"]+=1
    return {k:c[k]for k in ("left","right","together","apart","absent","status")}


def paired(truth,a,b):
    left,right = positives(truth,a),positives(truth,b)
    c = Counter()
    for k,m in left.items():
        n = right[k]
        yes,no = m["hit"],n["hit"]
        if yes and no:
            c["joint"]+=1
        elif yes:
            c["first"]+=1
            c["secondOffer"]+=int(n["offer"])
            c["secondNet"]+=int(n["net"])
        elif no:
            c["second"]+=1
            c["firstOffer"]+=int(m["offer"])
            c["firstNet"]+=int(m["net"])
        elif m["visible"]:
            c["neither"]+=1
        c["leftSignal"] += int(m["reported"])
        c["rightSignal"] += int(n["reported"])
        c["reference"] += int(n["visible"])
    stats = {k:c[k] for k in ("joint","first","secondOffer","secondNet","second","firstOffer","firstNet",
            "neither","leftSignal","rightSignal","reference")}
    stats.update(stability(a,b),frames=len(a))
    verify_pair(stats)
    return stats


def verify_pair(d):
    require(d["joint"]+d["first"]+d["second"]+d["neither"]==d["reference"] and
            d["left"]+d["right"]+d["together"]+d["apart"]+d["absent"]==d["frames"] and
            0<=d["firstNet"]<=d["firstOffer"]<=d["second"] and
            0<=d["secondNet"]<=d["secondOffer"]<=d["first"] and
            d["joint"]+d["first"]<=d["leftSignal"] and d["joint"]+d["second"]<=d["rightSignal"] and
            0<=d["status"]<=d["frames"],"paired outcomes")



def totals(rows):
    require(bool(rows),"empty set of clips")
    fields = set(rows[0])-{"quality","clip","scope","fps"}
    return {name:sum(r[name]for r in rows) for name in sorted(fields)}


def draw_changes(rows,ids):
    ids = list(ids)
    require(len(ids)>=2 and len(set(ids))==len(ids),"distinct bootstrap video ids")
    raw = {(r["clip"],r["quality"]):r for r in rows}
    rng = np.random.default_rng(291205)
    n = len(ids)
    samples = rng.integers(0,n,(REPS,n))
    curves = {}
    for q in QUALITIES:
        v = np.array([[raw[k,q][f] for f in ("tp","pred","ref")]for k in ids],dtype=np.int64)
        total = v.sum(axis=0)
        data = np.vstack([total,v[samples].sum(axis=1),total-v])
        denom = data[:,1]+data[:,2]
        require(np.all(denom>0),"undefined paired F1")
        curves[q] = 2*data[:,0]/denom
    intervals = []
    for value in QUALITIES[1:]:
        diff = curves[value]-curves[0]
        lower,upper = np.quantile(diff[1:REPS+1],[.025,.975])
        out = diff[1+REPS:]
        intervals.append(dict(quality=value,n=n,rounds=REPS,change=round(float(diff[0]),8),
            low=round(float(lower),8),high=round(float(upper),8),
            omitMin=round(float(out.min()),8),omitMax=round(float(out.max()),8),
            minWithout=ids[int(out.argmin())],maxWithout=ids[int(out.argmax())]))
    return intervals


def aggregates(scores,comparisons):
    modes,paired_rows = [],[]
    for arm in QUALITIES:
        selected = [z for z in scores if z["quality"]==arm and z["scope"]=="test"]
        metric = totals(selected)
        verify_metric(metric)
        metric.update(rates(metric["tp"],metric["pred"],metric["ref"]))
        modes.append(dict(quality=arm,clips=len(selected),**metric))
    for arm in QUALITIES[1:]:
        selected = [z for z in comparisons if z["quality"]==arm and z["scope"]=="test"]
        r = totals(selected)
        verify_pair(r)
        paired_rows.append(dict(quality=arm,clips=len(selected),**r))
    return modes,paired_rows


def inputs():
    complete = load(OUT/codec.TAG/"done.json")
    data = complete["history"]
    tag = codec.locked()
    require(complete["locked"]==tag and set(data)==set(map(str,SAMPLE)),"prior recording")
    ref = guard(TAG,[Path(__file__),HERE/"racket_codec.py",HERE/"RACKET_CODEC.md",
        STUDIO/"tools/racket_audit.py",OUT/codec.TAG/"done.json"])
    return dict(implementation=ref,source=tag,history=data)


def calculate(stamp):
    m = metadata()
    scores = []
    comparisons = []
    twin = []
    readings = {}
    guidance = {}
    for uid in SAMPLE:
        streams = {}
        for arm in QUALITIES:
            sig = codec.signature(uid,arm,stamp["source"],m)
            streams[arm],check = codec.read(sig)
            if arm==0:
                require(stamp["history"][str(uid)]==check,"same repeat accounting")
        truth = labels(RAW/"rack"/f"{uid:04}.csv")
        prior = load(OUT/"rv-auto"/(str(uid)+".json"))
        require(file_hash(RAW/"rack"/f"{uid:04}.csv")==prior["annotationHash"],"label provenance")
        condition = dict(clip=uid,scope="test"if uid in TEST else "twins",fps=m[uid]["fps"])
        for arm,stream in streams.items():
            metric = measure(m[uid],truth,stream)
            if arm==0 and stamp["history"][str(uid)]["different"]==0:
                for field in ("tp","pred","ref","labels","frames"):
                    require(metric[field]==prior[field],"disagrees with prior result "+field)
            scores.append(dict(**condition,quality=arm,**metric))
            if arm:
                case = paired(truth,streams[0],stream)
                comparisons.append(dict(**condition,quality=arm,**case))
        if uid in POSITIVES:
            readings[uid] = streams
            guidance[uid] = truth
    a,b = POSITIVES
    require(set(guidance[a])==set(guidance[b]),"cross-label frames")
    for q in QUALITIES:
        for uid in POSITIVES:
            case = paired(guidance[uid],readings[a][q],readings[b][q])
            twin.append(dict(quality=q,source=uid,**case))
    modes,pairs = aggregates(scores,comparisons)
    return dict(scores=scores,comparisons=comparisons,cross=twin,modes=modes,pairs=pairs,
                changes=draw_changes(scores,TEST),history=stamp["history"])



def validate(d):
    targets = {(k,m)for k in SAMPLE for m in QUALITIES}
    matrix = {}
    for r in d["scores"]:
        key = r["clip"],r["quality"]
        require(key in targets and r["scope"]==("test"if key[0] in TEST else "twins"),"record membership")
        targets.remove(key)
        matrix[key] = r
        verify_metric(r)
    require(not targets and set(d["history"])==set(map(str,SAMPLE)),"quality coverage")
    links = {(k,m)for k in SAMPLE for m in QUALITIES[1:]}
    for q in d["comparisons"]:
        key = uid,mode = q["clip"],q["quality"]
        require(key in links and q["scope"]==matrix[key]["scope"],"matching quality")
        links.remove(key)
        a,b = matrix[uid,0],matrix[key]
        verify_pair(q)
        require(a["frames"]==b["frames"]==q["frames"] and a["ref"]==b["ref"]==q["reference"]
                and q["first"]+q["joint"]==a["tp"] and q["second"]+q["joint"]==b["tp"]
                and q["leftSignal"]==a["pred"] and q["rightSignal"]==b["pred"],"paired identities")
    require(not links,"every paired quality")
    cross = {(uid,m)for uid in POSITIVES for m in QUALITIES}
    for r in d["cross"]:
        key = uid,m = r["source"],r["quality"]
        require(key in cross and r["frames"]==600,"crossed clips")
        cross.remove(key)
        verify_pair(r)
        side = "first" if uid==POSITIVES[0] else "second"
        require(r[side]+r["joint"]==matrix[key]["tp"] and r["leftSignal"]==matrix[POSITIVES[0],m]["pred"]
                and r["rightSignal"]==matrix[POSITIVES[1],m]["pred"],"within-clip score")
    require(not cross,"all reference swaps")
    require(aggregates(d["scores"],d["comparisons"])==(d["modes"],d["pairs"]) and
            all(r["frames"]==6705 and r["clips"]==22 for r in d["modes"]) and
            draw_changes(d["scores"],TEST)==d["changes"],"repeated summaries")
    return d


def collect():
    data = load(REPORT)
    require(inputs()==data["signature"],"frozen codec method")
    return validate(data["result"])


def csv_files(d):
    audit = [dict(q,**d["history"][str(q["clip"])]) if q["quality"]==0 else q for q in d["scores"]]
    return {"codec-condition.csv":audit,"codec-pairs.csv":d["comparisons"],
            "codec-offsets.csv":d["cross"],"codec-change.csv":d["changes"]}


if __name__=="__main__":
    stamp = inputs()
    report = validate(calculate(stamp))
    require(inputs()==stamp,"same input version")
    save(REPORT,dict(signature=stamp,result=report))
    print({k:len(t)for k,t in csv_files(collect()).items()})
    for prop in ("modes","pairs","changes","cross"):
        for r in report[prop]:
            print(prop,r)

