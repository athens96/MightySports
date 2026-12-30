"""Join only matching groups. Never add annotations from other providers or shift clocks silently."""
from __future__ import annotations

from collections import Counter,defaultdict
from itertools import product
import statistics

from common import OUT,load,ratio,rates
import restart_live as live
import restart_video as video
from restart_live import rt,rs,source,require,stream

TAGS=((live.TAG,30),(source.TAG,30),(rt.TAG,10),(rs.TAG,7))
RESTARTS=("direct","restart","corner","throw","penalty","goal")
CLOCK_KINDS=("all",*RESTARTS,"shot")
WATCH=("before","record","ahead","last","onset")
SCORE=("calls","time","ref","available","team","actor","kind","both","absError","signedError",
        "early","late","held","missing","named")
DETAIL=("n","emitted","right","own","other","delay","before200","right200","none","gain","loss","steady")
SPORTS=("metrica","dfl")
CHECKS={"metrica":(3,247),"dfl":(7,659)}
CLIP_COUNTS=dict(start=15,corner=17,restart=16,penalty=1,clear=18,other=97,total=49)
CLIP_KEYS=("n","sham","examined","clock","hasScreen","ground","ball","groundHit","signals","returned",
           "near","time","kind","hit","joint","wall","prior","anywhere","wallNear","priorNear","anywhereNear")


def record(c,fields):return {k:c.get(k,0)for k in fields}


def reduced(rows,names,values,maxima=()):
    groups={}
    for row in rows:
        group=tuple(row[k]for k in names)
        counter=groups.setdefault(group,Counter())
        counter.update(record(row,values))
        for k in maxima:counter[k]=max(row[k],counter[k])
    return [dict(**dict(zip(names,slot,strict=True)),**c)for slot,c in sorted(groups.items())]


def family(key):
    return "metrica"if key.startswith("M")else "dfl"if key.startswith("J")else "skill"


def percentile(xs):
    return round(float(statistics.median(xs)),5)if xs else None


def near(where,limit=5):
    return bool(where and where["valid"]and where["gap"]<=limit)


def observe(items,k):
    c=Counter()
    linked=[x for x in items if x["gap"]is not None]
    steps=[q["gap"]for q in linked]
    pairs=[(q["record"],q["onset"])for q in linked]
    c.update(n=len(items),linked=len(linked),lag=percentile(steps),before=sum(n<0 for n in steps),
             late=sum(n>0 for n in steps),earliest=min(steps,default=None),latest=max(steps,default=None),
             gain=sum(not near(x)and near(y)for x,y in pairs),loss=sum(near(x)and not near(y)for x,y in pairs),
             new=sum(near(y)for x,y in pairs),old=sum(near(x)for x,y in pairs))
    require(c["gain"]-c["loss"]==c["new"]-c["old"],"paired location error")
    out=[]
    for code in WATCH:
        rows=[q.get(code)for q in items if q.get(code)is not None]
        good=[r for r in rows if r["valid"]]
        moves=[r["jump"]for r in good if r["jump"]is not None]
        observed=Counter(available=len(rows),located=len(good),fixed=sum(r["stationary"]for r in good),
              flip=sum(r["reversed"]<=5 for r in good),median=percentile([r["gap"]for r in good]),
              changed=len(moves),shift=percentile(moves),above=sum(x>5 for x in moves))
        for metres in (2,5,10):observed[f"hit{metres}"]=sum(near(r,metres)for r in good)
        walls=[r["visible"]for r in rows if r["visible"]is not None]
        observed["watched"]=len(walls)
        for i,title in enumerate(stream.MODES):
            observed[title]=sum(w[i][0]>0 for w in walls)
            observed[title+"Shown"]=sum(w[i][1]>0 for w in walls)
        require(observed["hit2"]<=observed["hit5"]<=observed["hit10"]<=len(good),"location bands")
        if code=="onset":require(observed["hit5"]==c["new"],"onset match")
        require(len(rows)<=len(items)and (code in ("before","record")or len(rows)<=c["linked"]),"linked scopes")
        out.append(dict(label=code,**observed))
    return dict(kind=k,**c,positions=out)


def clock_analysis():
    code=rs.version()
    items=[]
    transitions=[]
    for key in stream.games():
        for q in rs.read(key,code):
            items.extend(q["items"])
            for hz in rs.RATES:
                for name,c in q["results"][str(hz)].items():
                    transitions.append(dict(game=key,hz=hz,half=q["half"],state=name,**c))
    combined=reduced(transitions,("hz","state"),("n","usable","fixed","quiet","stopped","above2","above5",
                          "above10","afterStill","changed"))
    focus=[x for x in items if x["kind"]in RESTARTS]
    require(len(items)==823 and len(focus)==659 and sum(q["gap"]is not None for q in focus)==655,
               "restart population and comparator")
    outcomes=[observe(focus if k=="all"else[q for q in items if q["kind"]==k],k)for k in CLOCK_KINDS]
    return combined,outcomes


def coverage():
    ver=source.version()
    raw=[]
    ranges=[]
    groups=[]
    for key in source.keys():
        for q in source.read(key,ver):
            label=dict(mode=q["mode"],game=key,half=q["period"])
            raw.append(dict(**label,**q["counts"]))
            for method,z in q["anchors"].items():
                ranges.extend(dict(**label,base=method,**r)for r in z["positions"])
                groups.extend(dict(**label,base=method,kind=k,**v)for k,v in z["groups"].items())
    def collapse(data,labels,ignore,maxima=()):
        keys=[k for k in data[0]if k not in (*labels,*ignore,*maxima)]
        require(all(row.keys()==data[0].keys()for row in data),"input columns")
        return reduced(data,labels,keys,maxima)
    basic=collapse(raw,("mode",),("game","half"),("longest",))
    bands=collapse(ranges,("mode","base","window"),("game","half"))
    specific=collapse(groups,("mode","base","kind"),("game","half"))
    total=collapse(groups,("mode","base"),("game","half","kind"))
    require(set(v["mode"]for v in basic)==set(source.CONDITIONS)and len(raw)==120,"feed profiles")
    for r in total:
        require(r["n"]==next(b["n"]for b in total if b["mode"][:-2]==r["mode"][:-2]and b["base"]==r["base"]),
                "same original events")
    return dict(coverage=basic,ranges=bands,instances=[*specific,*(dict(x,kind="all")for x in total)])



def taker():
    rev=rt.version()
    values=[]
    for key in rt.games():
        for q in rt.read(key,rev):
            values.append(dict(source=family(key),**q))
    data=reduced(values,("source","hz","kind","arm","method"),DETAIL)
    baseline={(s["source"],s["hz"],s["kind"]):s["right"]for s in data if (s["arm"],s["method"])==("base","0")}
    counted=defaultdict(Counter)
    for d in data:
        key=d["source"],d["hz"],d["kind"]
        require(baseline[key]==d["steady"]+d["loss"] and d["steady"]+d["gain"]==d["right"],"same baseline")
        check=counted[d["source"],d["hz"],d["arm"],d["method"]]
        if d["kind"]=="all":
            require(d["n"]==CHECKS[key[0]][1],"all game events")
            check.subtract(record(d,DETAIL))
        else:check.update(record(d,DETAIL))
    require(len(counted)==2*2*len(rt.ARMS)*len(rt.DELAYS)and all(not any(q.values())for q in counted.values()),
                 "method populations")
    return data


def retrieval():
    rev=live.version()
    values=[]
    scope=[]
    for key in source.keys():
        d=live.read(key,rev)
        for q in d["volume"]:scope.append(dict(source=family(key),game=key,**q))
        for r in d["rows"]:
            q=dict(source=family(key),game=key,**r)
            values.append(q)
    volume=reduced(scope,("source","hz","seen"),("samples","elapsed","total","gaps","named","fromGap","observed"))
    settings=("source","hz","clock","window","mode")
    clocks=reduced(values,(*settings,"label"),SCORE)
    games=reduced([v for v in values if v["label"]=="all"],("game",*settings),SCORE)
    totals=defaultdict(Counter)
    for q in clocks:
        key=tuple(q[k]for k in settings)
        require(q["ref"]>=q["available"]>=q["time"]>=q["named"]>=q["team"]>=q["actor"]>=q["both"]and
         q["calls"]>=q["kind"]>=q["both"]and q["time"]>=q["early"]+q["late"] and
         q["absError"]<=q["window"]*q["time"],"time and subgroup outcomes")
        if q["label"]=="all":
            n=CHECKS[q["source"]][1]
            calls=next(a["total"if q["mode"]=="all"else"named"]for a in volume if
                         (a["source"],a["hz"])==(q["source"],q["hz"]))
            require((q["ref"],q["available"],q["calls"])==(n,655 if q["clock"]=="linked"else n,calls),
                     "predicted signals independent of clock")
            totals[key].subtract(record(q,SCORE))
        else:totals[key].update(record(q,SCORE))
    require(len(totals)==60 and len(games)==324 and all(not any(t.values())for t in totals.values()),
               "retrieval groups")
    return dict(volume=volume,windows=clocks,games=games)


def check_consistency(d):
    for a in d["coverage"]:
        tag=a["mode"]
        source="skill"if tag in ("skill","detected")else tag[:-2]
        hz=25 if tag.endswith("25")else 10
        s=next(x for x in d["volume"]if(x["hz"],x["seen"],x["source"])==(hz,tag=="detected",source))
        # Coverage floors the last 25Hz tick per 10Hz bucket boundary and
        # the unprompted live scan chooses the first sample in the bucket.
        if source=="skill"or hz==25:
            require((s["samples"],s["observed"])==(a["samples"],a["seen"]),"same native frames")
        if source=="dfl":
            tr=[x for x in d["transitions"]if x["hz"]==hz]
            require(a["jump"]==sum(x["above5"]for x in tr)and a["pairs"]==sum(x["n"]for x in tr),
                       "same DFL transition counts")
    slots=[row for row in d["events"]if row["kind"]in RESTARTS]
    tot=d["events"][0]
    require(sum(s["linked"]for s in slots)==tot["linked"] and sum(s["n"]for s in slots)==tot["n"],
          "control kept separate")
    for k in ("n","fixed","above5","afterStill"):
        q=[c for c in d["transitions"]if c["hz"]==25]
        left=next(s for s in d["coverage"]if s["mode"]=="dfl25")
        require(sum(x[k]for x in q)==left[{"n":"pairs","above5":"jump"}.get(k,k)],"same ball motion counts")


def collect():
    transitions,events=clock_analysis()
    record=dict(**coverage(),**retrieval(),transitions=transitions,events=events,
                taker=taker(),delays=rt.DELAYS,ratings=list(live.WINDOWS))
    check_consistency(record)
    return record


def csv_files(q):
    moments=[]
    for row in q["events"]:
        k={a:b for a,b in row.items()if a!="positions"}
        for t in row["positions"]:moments.append(dict(**k,**t))
    return {"restart-gaps.csv":q["coverage"],"restart-motion.csv":q["transitions"],
            "restart-shifts.csv":moments,"restart-observations.csv":q["instances"],
            "restart-timebands.csv":q["ranges"],"restart-takers.csv":q["taker"],
            "restart-volume.csv":q["volume"],"restart-scan.csv":q["windows"],"restart-games.csv":q["games"]}


def film(modes):
    data=[]
    for mode in modes:
        for q in video.read(mode).values():
            for t in q["rows"]:
                label="other"if t["label"]=="else"else t["label"]
                model="fallback"if t["arm"]=="fallback"else mode
                for group in ("all",q["part"]):
                    for category in ([label,"total"]if label in video.ANNOTATED.values()else [label]):
                        data.append(dict(group=group,method=model,gate=t["gate"],label=category,window=t["window"],
                                         **record(t,CLIP_KEYS)))
    output=reduced(data,("group","method","gate","label","window"),CLIP_KEYS)
    for q in output:
        if q["group"]=="all":
            require(q["n"]==CLIP_COUNTS[q["label"]],"all public references")
        require(q["returned"]<=q["signals"]and q["kind"]<=q["time"]<=q["n"]and
              q["joint"]<=q["hit"]<=q["time"]<=q["near"]<=q["signals"]and
              q["groundHit"]<=q["ground"]<=q["hasScreen"]<=q["clock"]<=q["examined"],"movie opportunities")
    expected=len(set((t["group"],t["label"])for t in output))
    require(len(output)==expected*len(video.GATES)*len(video.WINDOWS)*sum(len(video.MODES[m])for m in modes),
             "broadcast comparisons")
    return output


def film_csv(table):
    return {"restart-clips.csv":table}


if __name__=="__main__":
    readings=collect()
    print({k:len(r)for k,r in csv_files(readings).items()})
    available=[k for k in video.MODES if video.file(k).exists()]
    if available:print(available,len(film(available)))

