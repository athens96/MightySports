"""Inspect the already frozen corner outputs, including within-game performance and reliability."""
from __future__ import annotations

from collections import Counter,defaultdict
from itertools import product
import numpy as np

from common import OUT,HERE,guard,load,save,file_hash,ratio
import corner_report as study
from corner_report import corner_models,require,SCOPES,TARGETS,TIMES,ARMS,COUNTERS

TAG="corner-limits"
FILE=OUT/TAG/"report.json"
BINS=(.1,.2,.3,.5)
FAMILIES=("unknown","near","away")
REFERENCE=-1000


def version():
    return guard(TAG,[HERE/k for k in ("CORNER_CONDITIONS.md","corner_outcomes.py","corner_report.py",
                               "corner_models.py","corner_front.py","common.py")])


def signature(code):
    return dict(code=code,summary=study.version(),fit=corner_models.version(),
           inputs=[file_hash(f)for f in (study.OUTPUT,corner_models.OUTPUT,corner_models.TARGET)])


def group(all_rows):
    groups=defaultdict(list)
    for row in all_rows:
        k=row["target"],row["offset"]
        groups[(row["scope"],*k)].append(row)
        if row["scope"]in ("test","val"):groups[("review",*k)].append(row)
    return groups


def breakdown(y,p,base,alarms):
    ref=int(y.sum())
    n=len(y)
    return dict(n=n,truth=ref,stated=ratio(float(p.sum()),n),rate=ratio(ref,n),
              tp=int((alarms&y).sum()),calls=int(alarms.sum()),
              loss=ratio(float(((y-p)**2).sum()),n),baseline=ratio(float(((y-base)**2).sum()),n))


def method(records,arm,check):
    seen=set()
    results=Counter()
    ys=[]
    probs=[]
    base=[]
    active=[]
    groups=[]
    for r in records:
        require(r["game"]not in seen,"distinct held out matches")
        seen.add(r["game"])
        y=np.asarray(r["y"],bool)
        ref=np.asarray(r["scores"]["constant"]["pred"])
        p=np.asarray(r["scores"][arm]["pred"])
        errors=(y-ref)**2-(y-p)**2
        gain=errors.mean()
        results["less"if gain>1e-9 else"more"if gain< -1e-9 else"equal"]+=1
        diag=np.asarray(r["diagnostics"])
        known=diag[:,COUNTERS.index("ball")].astype(bool)
        away=diag[:,COUNTERS.index("advanced")].astype(bool)
        require(not (away&~known).any(),"position context")
        ys.extend(y)
        probs.extend(p)
        base.extend(ref)
        active.extend(p>r["scores"][arm]["threshold"])
        groups.extend(known.astype(int)+away.astype(int))
    y,p,base,made=map(np.asarray,(ys,probs,base,active))
    def deck(labels):
        rows=[breakdown(y[a],p[a],base[a],made[a])for a in labels]
        for k,v in dict(n=check["n"],truth=check["alerts"]["ref"],tp=check["alerts"]["tp"],
                          calls=check["alerts"]["pred"]).items():
            require(sum(t[k]for t in rows)==v,"same counts in every cut")
        return rows
    buckets=np.searchsorted(BINS,p,side="right")
    return {**{k:results[k]for k in ("less","more","equal")},
             "bands":deck([buckets==i for i in range(len(BINS)+1)]),
             "context":deck([np.array(groups)==i for i in range(len(FAMILIES))])}


def extra(raw,rows):
    counts={}
    g=group(rows)
    for name,target,when in product(SCOPES,TARGETS,TIMES):
        q=raw[name][target][str(when)]
        for arm in ARMS:
            r=q["comparisons"][arm]
            v=method(g[name,target,when],arm,r)
            obs=q["observed"]
            require(v["more"]+v["equal"]+v["less"]==q["games"]and
              q["n"]==obs["ball"]+v["context"][0]["n"]and v["context"][2]["n"]==obs["advanced"],
                 "same input availability")
            counts.setdefault(name,{}).setdefault(target,{}).setdefault(str(when),{})[arm]=v
    return counts


def collect():
    doc=load(FILE)
    rev=version()
    sig=signature(rev)
    require(doc["signature"]==sig,"unchanged corner review")
    report=study.read(sig["summary"])
    for name,target,when in product(SCOPES,TARGETS,TIMES):
        r=report[name][target][str(when)]
        for arm in ARMS:
            m=doc["data"][name][target][str(when)][arm]
            require(len(m["bands"])==5 and len(m["context"])==3,"diagnostic coverage")
            r["comparisons"][arm].update(m)
    return dict(limits=BINS,offsets=TIMES,estimates=report,draws=study.DRAWS)


def flatten(d,keys):
    return {k:d[k]for k in keys}


def csv_files(p):
    scores=[]
    signals=[]
    reliability=[]
    for scope,target,ms in product(SCOPES,TARGETS,TIMES):
        keys=dict(scope=scope,target=target,offset_ms=ms)
        s=p["estimates"][scope][target][str(ms)]
        signals.append(dict(**keys,**flatten(s,("n","positives","games","smallest","largest","minN","maxN","common")),
                         **s["observed"],**{k+"_yes":v["positive"]for k,v in s["subsets"].items()}))
        for arm,q in s["comparisons"].items():
            scores.append(dict(**keys,model=arm,**flatten(q,("n","probability","mae","correct","loss","gain","ranking",
                        "local","pairs","compared","shifted","delta","rotatedAUC","cutLow","cutHigh","less","equal","more")),
                     low=q["range"][0],high=q["range"][1],rot_low=q["rotation"][0],rot_high=q["rotation"][1],
                     **q["alerts"],**{"half_"+k:v for k,v in q["half"].items()}))
            if ms!=REFERENCE:continue
            for name,levels in (("bands",("b0","b1","b2","b3","b4")),("context",FAMILIES)):
                for j,(label,part)in enumerate(zip(levels,q[name],strict=True)):
                    reliability.append(dict(**keys,model=arm,dimension=name,band=label,
                         lower=(0.,*BINS)[j]if name=="bands"else None,
                         upper=(*BINS,1.)[j]if name=="bands"else None,**part))
    return {"corner-probabilities.csv":scores,"corner-features.csv":signals,"corner-reliability.csv":reliability}


def run():
    rev=version()
    sig=signature(rev)
    if not FILE.exists():
        data=extra(study.read(sig["summary"]),corner_models.read(sig["fit"]))
        require(sig==signature(version()),"same prediction sources")
        save(FILE,dict(signature=sig,data=data))
    q=collect()
    print({k:len(v)for k,v in csv_files(q).items()})
    for target in TARGETS:
        c=q["estimates"]["teams"][target]["-1000"]["comparisons"]["movement"]
        print(target,c["less"],c["more"],[(v["tp"],v["calls"],v["truth"],v["n"])for v in c["context"]])


if __name__=="__main__":run()

