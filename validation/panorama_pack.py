"""Summaries of the two distinct SoccerTrack v2 timelines."""
from __future__ import annotations

from collections import Counter
import numpy as np

from common import OUT,file_hash,load,summarize
import panorama_bas as actions
import panorama_media as media
import panorama_pixels as pixels
import panorama_run as app
import panorama_score as score

N=len(media.GAMES)


def totals(rows):
    data=Counter()
    for row in rows:
        data.update(row)
    return dict(data)


def action_summary(items):
    stats={k:totals(row[k]for row in items)for k in ("tags","labels","duplicate","timing")}
    for mode in ("main","noSwap","unique","first"):
        data=[row[mode]for row in items]
        counts=totals({k:v for k,v in t.items()if type(v)==int}for t in data)
        teams=totals({k:sum(x) for k,x in t["teams"].items()} for t in data)
        stats[mode]=dict(counts,teams=teams,
              changedScore=sum(r["main"]["score"]!=r[mode]["score"]for r in items),
              changedOutcome=sum(r["main"]["winner"]!=r[mode]["winner"]for r in items))
    if (stats["main"]["csv"]!=stats["tags"]["used"]or stats["main"]["grouped"]!=stats["tags"]["person"]or
            sum(stats["labels"].values())!=stats["tags"]["rows"] or stats["main"]["checkpoints"]!=stats["labels"]["GOAL"]):
        raise ValueError("timeline accounting error")
    return stats


def timing(row):
    keys=("count","unique","duplicate","naive","lead","ambiguous")
    return {mode:{k:row["modes"][str(hz)][k] for k in keys} for mode,hz in app.MODES.items()}


def clock_summary(clips):
    return dict(n=sum(x["meta"]["n"] for x in clips),
                repeats=sum(x["meta"]["n"]-x["unique"] for x in clips),
                delayed=sum(x["offset"]>0 for x in clips),
                **{mode:totals(x["clock"][mode]for x in clips) for mode in app.MODES})


def metric(items):
    foot=np.asarray([d for q in items for d in q["foot"]])
    med,q9=np.quantile(foot,[.5,.9]).tolist()if len(foot)else(None,None)
    part={k:summarize([r[k]for r in items])for k in ("player","identity","relaxed")}
    part.update({k:sum(r[k] for r in items)for k in ("ids","flips","samples","play")})
    part["foot"]=dict(n=len(foot),median=med,p90=q9)
    part["bins"]=[totals(r["bins"][i]for r in items)for i in range(4)]
    if "windows" in items[0]:
        part["windows"]={str(s):totals(r["windows"][str(s)]for r in items)for s in score.SPANS}
        if "naive"in items[0]:
            part["naive"]=sum(r["naive"]for r in items)
            part["maps"]=sum(r["maps"]for r in items)
    if (len(foot)!=part["player"]["tp"] or part["player"]["ref"]!=22*part["samples"]
            or sum(r["hit"] for r in part["bins"])!=part["player"]["tp"]):
        raise ValueError("inconsistent scale metrics")
    return part


def aggregate(docs):
    both=totals(q["joint"]for q in docs)
    n=sum(d["shared"]for d in docs)
    modes={m:{k:metric([d["modes"][m][k]for d in docs])for k in ("all","common")} for m in app.MODES}
    for m in app.MODES:
        s=modes[m]["common"]
        if s["samples"]!=n or s["player"]["tp"]!=both["both"]+both[m] or s["player"]["ref"]!=sum(both.values()):
            raise ValueError("common sample counts differ")
    return dict(joint=both,shared=n,modes=modes,clips=len(docs))


def collect(complete=False):
    rev=actions.version()
    pc=pixels.revision()
    if complete:
        sr=score.revision()
    clips=[]
    docs=[]
    for key,m in media.media().items():
        bas=load(OUT/actions.TAG/(key+".json"))
        if bas["version"]!=rev or bas["key"]!=key or bas["hash"]!=file_hash(actions.source(key)):
            raise ValueError("different BAS file")
        verified=pixels.read(m,pc)
        event={k:v for k,v in bas.items()if k not in ("hash","key","version")}
        info={k:v for k,v in m.items()if k not in ("size","digest")}
        row=dict(meta=info,actions=event,offset=verified["clock"]["offset"],clock=timing(verified),
                 unique=verified["unique"])
        if complete:
            d=score.read(m,sr)
            docs.append(d)
            if d["clock"]!=verified["clock"]:
                raise ValueError("offset changed")
            row["video"]=aggregate([d])
            for mode in app.MODES:
                if row["video"]["modes"][mode]["all"]["samples"]!=row["clock"][mode]["count"]:
                    raise ValueError("different time step count")
        clips.append(row)
    groups={}
    if complete:
        for split in ("all",*media.SPLITS):
            groups[split]=aggregate([d for d in docs if split=="all" or d["meta"]["split"]==split])
    return dict(clips=clips,actions=action_summary([q["actions"]for q in clips]),
                clock=clock_summary(clips),groups=groups)


def clock_rows(data):
    for c in data["clips"]:
        name=c["meta"]
        for mode,x in c["clock"].items():
            yield dict(**name,offsetMicroseconds=c["offset"],nativeUnique=c["unique"],
                     mode=mode,hz=app.MODES[mode],**x)


def action_rows(data):
    for c in data["clips"]:
        doc=c["actions"]
        for method in ("main","noSwap","first","unique"):
            r=doc[method]
            d=dict(match=c["meta"]["match"],seq=c["meta"]["seq"],method=method,
                   firstHalfLeft=r["half"][0],firstHalfRight=r["half"][1],left=r["score"][0],right=r["score"][1],
                   outcome=r["winner"],**{k:r[k]for k in ("csv","grouped","players","checkpoints")})
            for k,v in r["teams"].items():
                d[k+"Left"],d[k+"Right"]=v
            if method=="main":
                d.update(doc["tags"],**doc["timing"])
                for k in actions.ALL:
                    d["feed_"+k.lower().replace(" ","_")]=doc["labels"].get(k,0)
                for k in ("DRIVE","SHOT"):
                    d["duplicate_"+k.lower()]=doc["duplicate"].get(k,0)
            yield d


def video_rows(data):
    for c in data["clips"]:
        v=c["video"]
        for mode,table in v["modes"].items():
            for group,q in table.items():
                out=dict(**c["meta"],mode=mode,scope=group,**{k:q.get(k)for k in ("samples","play","maps","ids","flips","naive")})
                for k in ("player","identity","relaxed","foot"):
                    out.update({k+"_"+f:x for f,x in q[k].items()})
                for i,label in enumerate(("lt6","lt10","lt16","ge16")):
                    out.update({label+"_"+f:x for f,x in q["bins"][i].items()})
                if group=="all":
                    for s,d in q["windows"].items():
                        out.update({"span_"+s+"_"+k:n for k,n in d.items()})
                else:
                    out.update({"common_"+k:u for k,u in v["joint"].items()})
                yield out


def csv_files(d):
    data={"wide-feed.csv":action_rows(d),"wide-clock.csv":clock_rows(d)}
    if d["groups"]:
        data["wide-results.csv"]=video_rows(d)
    return data


if __name__=="__main__":
    data=collect(True)
    for name,rows in csv_files(data).items():
        print(name,sum(1 for _ in rows))

