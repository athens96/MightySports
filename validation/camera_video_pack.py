"""Attribution from the same players in the image to team boards after reprojection."""
from __future__ import annotations

import argparse
from collections import Counter,defaultdict
from contextlib import contextmanager
from itertools import chain

import numpy as np
from common import HERE,OUT,CACHE,file_hash,guard,load,save
from camera_inventory import require
import camera_video as study
import gs_board_pack as team
import gs_pack as base
import gs_quality as quality
from gs_pack import distances,total

TAG="mark-video-report"
REPORT=OUT/TAG/"evidence.json"
TABLES=CACHE/TAG
FILES=("pitch-video","pitch-formations","pitch-timeline","pitch-controls","pitch-motion")
PARTS={"full":("standard","full"),"common6":("standard","common"),"common10":("detail","common")}
STRIP=("mapped","pitch","xy","within2","side2","both5Ref","both5","withBallRef","withBall")
SIMPLE=("samples","mapped","pitch","xy","within1","within2","within5","side2",
        "both5Ref","both5","withBallRef","withBall")


def version():
    return guard(TAG,[HERE/k for k in ("camera_video_pack.py","camera_video.py","gs_pack.py",
        "gs_quality.py","gs_board_pack.py","gs_board_score.py","gs_seconds.py","gs_score.py",
        "CAMERA_PLAYERS.md")])


def variants(modes):
    return {key:pair for key,pair in PARTS.items()if pair[0]in modes}


def index():
    d=load(OUT/(quality.TAG+".json"))
    require(d["rev"]==quality.version()and len(d["clips"])==base.N,"clip inventory")
    return d["clips"]


def stamps(device,modes):
    clips=index()
    checks={}
    for mode in modes:
        checks[mode]={k:file_hash(study.path(mode,k))for k in clips}
    return dict(code=version(),device=device,clips=checks,images=file_hash(study.risk.TUNE),
                inventory=file_hash(OUT/(quality.TAG+".json")))


def playback(key,split,mode,device,revision,complete):
    frames=study.read(key,split,mode,device,revision)
    if mode=="standard":
        current=frames["full"]["methods"]["app"]
        known=study.score.read(key,split,mode,study.score.revision())
        motion=study.seconds.read(key,split,mode,study.seconds.revision())
        shapes=study.geometry.read(mode,key,study.geometry.revision())["V"]
        require(current["counts"]==known["counts"] and current["errors"]==known["errors"] and
                current["board"]==shapes and current["trajectory"]==motion and frames["full"]["left"]==known["left"],
                "could not reproduce the published standard result")
    if complete:
        previous=study.score.read(key,split,"paired",study.score.revision())["summary"][mode]
        selected=frames["common"]["methods"]["app"]
        require(selected["counts"]==previous["counts"]and selected["errors"]==previous["errors"]and
                frames["common"]["left"]==previous["left"],"different common samples")
    return frames


def motion(rows):
    times={}
    for span in ("1","2"):
        groups=[r["trajectory"]["motion"][span]for r in rows]
        c=total(r["counts"]for r in groups)
        errs=distances(list(chain.from_iterable(r["motion"]for r in groups)))
        require(errs["n"]==c["mapped"]and c["stable"]<=c["mapped"]<=c["players"],"displacements")
        times[span]=dict(**c,delta=errs)
    return times


def control(rows):
    items=[r["diagnostic"]for r in rows]
    c=total(d["counts"]for d in items)
    a=np.asarray(list(chain.from_iterable(d["errors"]for d in items)),float).reshape(-1,3)
    require(len(a)==c["bothInside"],"paired foot origins")
    return dict(counts=c,reference=distances(a[:,0]),observed=distances(a[:,1]),disagreement=distances(a[:,2]))


def distributions(records):
    arms={}
    label=team.pool([d["labels"]for d in records])
    for name in study.ARMS:
        rows=[d["methods"][name]for d in records]
        table=base.mode_summary(rows)
        metrics=team.pool([r["board"]for r in rows])
        require(metrics["agreement"]["both"]+metrics["agreement"]["missing"]==label["counts"]["ranked"],
                "team opportunity")
        joins={k:total(d["difference"][k]for d in rows)for k in rows[0]["difference"]}
        result=dict(**table,team=metrics,pairs=joins)
        if "trajectory"in rows[0]:result["motion"]=motion(rows)
        if "diagnostic"in rows[0]:result["control"]=control(rows)
        arms[name]=result
    return dict(reference=label,methods=arms)


def seconds(rows):
    strip={}
    for arm in study.ARMS:
        bins=rows["methods"][arm]["trajectory"]["bins"]
        wanted=[study.seconds.FIELDS.index(k)for k in STRIP]
        extracted=[[b[i]for i in wanted]for b in bins]
        require(len(extracted)==30 and np.sum(extracted,axis=0).tolist()==
                [rows["methods"][arm]["counts"][k]for k in STRIP],"one-second agreement")
        strip[arm]=extracted
    return strip


def times(metadata,strip):
    for n in range(30):
        record=dict(**metadata,second=n)
        for arm,rows in strip.items():
            record.update({arm+"_"+k:v for k,v in zip(STRIP,rows[n],strict=True)})
        yield record


def to_table(metadata,label,group,all_rows):
    for arm,d in group["methods"].items():
        meta=dict(**metadata,view=label,method=arm)
        all_rows["pitch-video"].append(dict(**meta,**d["counts"],**base.flat(d["pairs"],"compare"),
                                        **base.flat(d["ground"],"error")))
        z=d["team"]
        all_rows["pitch-formations"].append(dict(**meta,**base.flat(group["reference"]["counts"],"ref"),
                      **base.flat(z["counts"],"estimated"),**base.flat(z["agreement"],"agreement"),
                      **base.flat(z["ranges"],"span")))
        if "motion"in d:
            for s,r in d["motion"].items():
                all_rows["pitch-motion"].append(dict(**meta,duration=int(s),**base.flat(r)))
        if "control"in d:
            all_rows["pitch-controls"].append(dict(**meta,**base.flat(d["control"])))


def shrink(view):
    for arm in view["methods"].values():
        arm["errors"]=np.asarray(arm["errors"],float).reshape(-1,3)
        if "diagnostic"in arm:
            c=arm["diagnostic"]
            c["errors"]=np.asarray(c["errors"],float).reshape(-1,3)
        if "trajectory"in arm:
            q=arm["trajectory"]
            q.pop("bins")
            for item in q["motion"].values():item["motion"]=np.asarray(item["motion"],float)
        for k,v in arm["board"]["errors"].items():arm["board"]["errors"][k]=np.asarray(v,float)


def compact(view):
    m={}
    for k,values in view["methods"].items():
        counts={q:values["counts"][q]for q in SIMPLE}
        counts.update(median=values["ground"]["median"],best=values["team"]["agreement"]["best"],
                      sameBest=values["team"]["agreement"]["sameBest"],ranked=values["team"]["counts"]["ranked"])
        m[k]=counts
    return dict(arms=m,ref=view["reference"]["counts"]["ranked"])


def run(device,modes):
    require(modes==["standard"]or modes==list(study.MODES),"start at standard cadence")
    tag=stamps(device,modes)
    indices=index()
    rev=study.version()
    table={k:[]for k in FILES}
    clips=[]
    groups=defaultdict(lambda:defaultdict(list))
    for i,(key,r)in enumerate(indices.items(),1):
        split=r["split"]
        action=base.anchor(key)
        require(action["game"]==r["game"],"game anchor")
        metadata=dict(clip=key,game=r["game"],split=split,half=r["half"],action=action["action"],
                      anchor=action["anchor"],shown=action["shown"])
        by_mode={mode:playback(key,split,mode,device,rev,len(modes)==2)for mode in modes}
        if len(modes)==2:
            a,b=(q["common"]["labels"]for q in by_mode.values())
            require(a==b,"mismatched common team samples")
        strip=seconds(by_mode["standard"]["full"])
        table["pitch-timeline"].extend(times(metadata,strip))
        snapshots={}
        for name,(mode,subset)in variants(modes).items():
            view=by_mode[mode][subset]
            summary=distributions([view])
            snapshots[name]=compact(summary)
            to_table(metadata,name,summary,table)
            shrink(view)
            for unit in ("all",split,"game-"+str(r["game"])):groups[unit][name].append(view)
        clips.append(dict(**metadata,strip=strip,summaries=snapshots))
        if i%25==0:print(i,key,flush=True)
    summaries={}
    for group,maps in groups.items():
        n=len(maps["full"])
        games=sorted(set(c["game"]for c in clips if group in ("all",c["split"],"game-"+str(c["game"]))))
        summaries[group]=dict(clips=n,games=games,parts={k:distributions(rows)for k,rows in maps.items()})
    for k,output in summaries["all"]["parts"].items():
        print(k,{m:(z["counts"]["within2"],z["counts"]["pitch"],z["counts"]["withBall"],
                    z["ground"]["median"],z["team"]["agreement"]["sameBest"])for m,z in output["methods"].items()},
                    flush=True)
    links={}
    for name,items in table.items():
        p=TABLES/(name+".json")
        require(items,"no video rows")
        save(p,items)
        links[name]=file_hash(p)
    save(REPORT,dict(source=tag,links=links,content=dict(clips=clips,groups=summaries,modes=modes,fields=STRIP)))


def collect(final=True):
    doc=load(REPORT)
    d=doc["content"]
    require(doc["source"]==stamps(doc["source"]["device"],d["modes"]) and
            all(file_hash(TABLES/(k+".json"))==doc["links"][k]for k in FILES),"player camera report")
    require(not final or d["modes"]==list(study.MODES),"incomplete video")
    return d


def tables():
    return {k+".csv":load(TABLES/(k+".json"))for k in FILES}


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--mode",action="append",choices=study.MODES)
    cli.add_argument("--device",choices=("mps","cpu"),default="mps")
    args=cli.parse_args()
    run(args.device,args.mode or list(study.MODES))

