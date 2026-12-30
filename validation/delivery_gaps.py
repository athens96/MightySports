"""At both ends of the same pass, distinguish missing coordinates, resets, and distance limits."""
from __future__ import annotations

from bisect import bisect_left,bisect_right
from collections import Counter
from itertools import product
import time

from common import HERE,OUT,load,save,guard,file_hash
import delivery_span as span
import delivery_provider as tags
from delivery_provider import require,review,labels,tuning,board,STYLES

TAG="pass-interval-gaps"
FILE=OUT/TAG/"scores.json"
STAGES=("ref","points","owner","contact","continuous","adjacent","motion","short","tp")


def version():
    return guard(TAG,[HERE/n for n in ("DELIVERY_SPAN.md","delivery_span.py","delivery_gaps.py",
       "delivery_provider.py","delivery_score.py","matchers.py","camera_inventory.py","common.py")])


def signature():
    return dict(code=version(),study=span.version(),traces=file_hash(span.REPORT),
       post=tags.signature(),tags=file_hash(tags.FILE))


class Opportunities:
    def __init__(self,frames,results,mode):
        self.frames=frames
        self.column=3 if mode=="native"else 4
        self.clocks=[(r[0],r[1])for r in frames]
        require(all(a<b for a,b in zip(self.clocks,self.clocks[1:])),"increasing clocks")
        self.contacts={(half,t,player):(i,seg)for i,(half,t,player,seg)in enumerate(results["contacts"])}
        require(len(self.contacts)==len(results["contacts"]),"unique contacts")
        self.edges={(q["scene"],q["from"],q["t"]):q for q in results["edges"]}
        require(len(self.edges)==len(results["edges"]),"one directed edge at a time")

    def around(self,half,t,player):
        start=bisect_left(self.clocks,(half,t-.600001))
        end=bisect_right(self.clocks,(half,t+.600001))
        points=[]
        owners=[]
        controls=[]
        for r in self.frames[start:end]:
            moment=r[1]
            if not r[2]&(1<<player):continue
            points.append(moment)
            if r[self.column]!=player:continue
            owners.append(moment)
            contact=self.contacts.get((half,moment,player))
            if contact is not None:controls.append((moment,*contact))
        return points,owners,controls

    def stage(self,e):
        a,p,x=self.around(e["scene"],e["from"],e["track"])
        b,q,y=self.around(e["scene"],e["t"],e["other"])
        if not (a and b and a[0]<b[-1]):return 0
        if not (p and q and p[0]<q[-1]):return 1
        if not (x and y and x[0][0]<y[-1][0]):return 2
        level=3
        for (start,i,group),(end,j,other)in product(x,y):
            if i>=j or group!=other:continue
            level=max(level,4)
            if j!=i+1:continue
            level=max(level,5)
            edge=self.edges.get((e["scene"],start,end))
            if not edge:continue
            require(all(e[k]==edge[k]for k in ("track","other","side")),"same annotated pair")
            level=max(level,6)
            if "native"in edge["arms"]:return 7
        return level


def groupings(rows,key):
    indices=set(range(len(rows)))
    result={("all","all"):indices}
    for kind in STYLES:
        result["actor",kind]={i for i,e in enumerate(rows)if e["checks"]["actor"][kind]is True}
    if board.population(key)=="skill":
        events=tags.routes.labels.tags(load(board.BASE/(key+".json")))
        flags,_=tags.public_sets(events,rows)
        for variant,kind in product(tags.VARIANTS,STYLES):
            target=flags[kind,variant]["target"]
            result[variant,kind]={i for i,e in enumerate(rows)if e["id"]in target}
    return result


def comparisons(edges,rows):
    results=[]
    passes={k:span.select(edges,k)for k in span.WINDOWS}
    def uid(e):return e["scene"],e["from"],e["t"]
    baseline={uid(e)for e in passes["native"]}
    compared={}
    for clock in review.WINDOWS:
        old=None
        for trial,events in passes.items():
            links=review.correspond(events,rows,clock)
            records=set(links.values())
            kept={uid(events[i])for i in links}
            require(baseline<={uid(e)for e in events},"all retained proposals")
            if old is None:
                original=len(events)
                old=records
                existing=kept
            require(len(old)<=len(records)<=len(old)+len(events)-original,"maximal match under fixed contact stream")
            results.append(dict(trial=trial,gate=clock,pred=len(events),tp=len(records),ref=len(rows),
               extra=len(events)-original,matchedExtra=len(kept-baseline),originalLoss=len(existing-kept),
               gain=len(records-old),loss=len(old-records),hold=len(records&old)))
            if clock=="600":compared[trial]=records
    return results,compared


def diagnose(trace,events,mode,groups):
    readings=trace["outputs"][mode]
    opportunities=Opportunities(trace["frames"],readings,mode)
    levels=[opportunities.stage(e)for e in events]
    trials,links=comparisons(readings["edges"],events)
    require(all(levels[i]>=7 for i in links["native"])and
            all(levels[i]>=6 for k in links for i in links[k]),"all links have underlying support")
    steps=[]
    for (basis,kind),records in groups.items():
        counts=Counter(levels[i]for i in records)
        stages={name:sum(counts[j]for j in range(n,8))for n,name in enumerate(STAGES[:-1])}
        early=records&links["native"]
        after={}
        for k in ("far","slow","both"):
            extra=records&links[k]
            after[k]=len(extra);after[k+"New"]=len(extra-early);after[k+"Lost"]=len(early-extra)
            require(after[k]<=stages["motion"],"feasible candidate")
        steps.append(dict(basis=basis,kind=kind,**stages,tp=len(early),**after))
    return steps,trials


def evaluate(key,source,earlier):
    rows=labels.read(key,labels.version())["rows"]
    groups=groupings(rows,key)
    results=[]
    for seen in span.variants.scopes(key):
        p=span.path(key,seen)
        require(file_hash(p)==source["targets"][p.name]["file"],"declared contacts")
        doc=span.read(key,seen,source["signature"])
        for mode in span.MODES:
            data=next(q for q in earlier if q["key"]==key and q["seen"]==seen)
            stats=next(q for q in data["trials"]if q["method"]==mode)
            base={q["kind"]:q for q in stats["metrics"]if q["gate"]=="600"and q["view"]=="seen"}
            steps,trials=diagnose(doc,rows,mode,groups)
            for row in steps:
                if row["basis"]=="actor":
                    t=base[row["kind"]]
                    require((row["ref"],row["tp"])==(t["ref"],t["passHit"]),"same positional references")
            for row in trials:
                if row["trial"]!="native":continue
                source_row=next(x for x in stats["metrics"]if x["gate"]==row["gate"])
                require((row["pred"],row["tp"],row["ref"])==
                    tuple(source_row[k]for k in ("cases","linked","samples")),"original pass totals")
            results.append(dict(key=key,sport=data["sport"],seen=seen,method=mode,steps=steps,trials=trials))
    return results


def read():
    q=load(FILE)
    require(q["signature"]==signature()and len(q["groups"])==92,"unchanged diagnostic groups")
    for t in q["groups"]:
        require(len(t["steps"])==(16 if t["sport"]=="skill"else 6)and len(t["trials"])==16,"all controls")
    return q["groups"]


def main():
    start=time.monotonic()
    if not FILE.exists():
        source=load(span.REPORT)
        stamp=signature()
        require(source["signature"]==stamp["study"]and len(source["targets"])==46,"interval inputs")
        earlier,_=tuning.read()
        groups=[]
        for key in board.roster():
            groups.extend(evaluate(key,source,earlier))
            print(key,len(groups),round(time.monotonic()-start,2),flush=True)
        require(signature()==stamp,"same prerequisites")
        save(FILE,dict(signature=stamp,groups=groups))
    print(len(read()),flush=True)


if __name__=="__main__":main()
