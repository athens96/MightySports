"""Portable ACB evidence, game-level tables and selected time-resolved position diagrams."""
from __future__ import annotations

from collections import Counter,defaultdict
import numpy as np

from acb import CELLS,PRED
from acb_source import ACB,FT,HZ,Q,TRACK,events,fixtures,source
from acb_delay import DELAY,TICKS
from collect import bootstrap
from common import OUT,load,rates,summarize,ratio,file_hash
from score_acb import TAG,KINDS,TRIALS
from screen_review import REVIEW,STEPS,assignments,status


def documents():
    for k,g in sorted(fixtures().items()):
        out=[load(OUT/tag/f"{k}.json")for tag in ("acb-quality",TAG,REVIEW,DELAY)]
        assert all(q["game"]==k for q in out)
        assert out[2]["trace"]==file_hash(PRED/"full25"/f"{k}.json")
        assert len(out[2]["rows"])==len(out[1]["refs"]["screen"])
        yield g,*out


def counts(rows):
    total=Counter()
    for r in rows:
        total.update(r)
    return dict(total)


def tabulate(docs,key):
    xs=[d["cells"][key]for _,_,d,_,_ in docs]
    totals={}
    intervals={}
    for trial in TRIALS:
        a=[q["score"][trial]for q in xs]
        totals[trial]={k:summarize([r[k]for r in a])for k in (*KINDS,"conditional","atConfirmation")}
        if trial=="base":
            for k in KINDS:
                intervals[k]=bootstrap([r[k]for r in a])
    kinds=defaultdict(Counter)
    for q in xs:
        for r in q["groups"]:
            kinds[(r["kind"],r["by"],r["value"])].update(tp=r["tp"],ref=r["ref"])
    return dict(totals=totals,uncertainty=intervals,touch=counts(q["touches"]for q in xs),
                sampling=counts(q["sampling"]for q in xs),
                splits=[dict(kind=k,by=b,value=v,**a) for (k,b,v),a in kinds.items()])


def pairs(d,why):
    refs=d["refs"]["screen"]
    assert [r["ref"]for r in refs]==[q["ref"]for q in why["rows"]]
    return zip(refs,why["rows"],strict=True)


def trace_summary(docs):
    all_rows=[(r,y)for _,_,d,w,_ in docs for r,y in pairs(d,w)]
    def summarize_switch(selected):
        c=Counter()
        for r,y in selected:
            c["n"]+=1
            c["guard"]+=int(y["oldRight"])
            c["both"]+=int(y["oldRight"]and y["newRight"])
            c["sameTwice"]+=int(y["at"]==y["after"]=="same")
            c["swapTwice"]+=int(y["at"]==y["after"]=="swapped")
            for slot in ("at","after"):
                c[slot+"_"+y[slot]]+=1
        return dict(c)
    def bucket(flag):
        return summarize_switch([(r,y)for r,y in all_rows if y.get("switch")and r["switch"]==flag])
    return dict(coverage={key:sum(z[key]for _,_,_,z,_ in docs)for key in ("events","ticks","trials")},
                stages=[dict(name=k,n=sum(q["stage"]>=i for r,q in all_rows))for i,k in enumerate(STEPS,1)],
                end=dict(Counter(y["end"]for r,y in all_rows if y["stage"]==6)),
                aligned=bucket(True),different=bucket(False))


def delays(docs,ref):
    rows=[q for *_,d in docs for q in d["rows"]]
    out=[]
    for dt in TICKS:
        tag=str(dt)
        for k in ("end","all"):
            kept=[r for r in rows if r["wait"][tag][k]]
            out.append(dict(ticks=dt,rule=k,known=sum(r["wait"][tag]["available"]for r in rows),
                            **rates(sum(r["hit"]for r in kept),len(kept),ref)))
    return out


def selection(r,y):
    if y["marked"]:
        if r["switch"]:
            return "both" if y["switch"]else "missed"
        if y["switch"]:
            return "retained" if y["at"]==y["after"]=="same"else "uncertain"
        return "no"
    if y.get("end")=="moved":
        return "moved"
    if y["stage"]==4:
        return "moving"
    return None


def diagram(k,g,r,y,arrays,section):
    t,p,b,side,people,ref_at,control=arrays
    i=int(t[:,0].searchsorted(r["t"]))
    assert t[i,0]==r["t"]and t[i,1]==r["scene"]
    keys=[r[key]for key in ("id","to","onGuard","bigGuard")]
    actors=keys+sorted(str(int(j))for j in p[i,:,0]if str(int(j))not in keys)
    assert len(set(actors))==len(actors)==10
    home={str(int(n))for n in p[i,:5,0]}
    def position(j):
        if j is None:
            return None
        return actors.index(j)if j in actors else None
    focus=r["t"]
    last=max(focus+65,(y.get("switch")or focus)+18,(y.get("fired")or focus)+12,y.get("last",focus))
    low=min(focus-38,y.get("start",focus)-12)
    def active(j):
        return (0<=j<len(t)and t[j,1]==r["scene"]and t[j,0]==focus+j-i
                and b[j,3]>=0 and set(str(int(a))for a in p[j,:,0])==set(actors))
    left=right=i
    while left>0 and t[left,0]>low and active(left-1):
        left-=1
    while right+1<len(t) and t[right,0]<last and active(right+1):
        right+=1
    frames=[]
    for j in range(left,right+1):
        ids={str(int(v[0])):v for v in p[j]}
        def coord(x,y):
            return [round(100*(14+x*FT)),round(100*(7.5-y*FT))]
        tick=int(t[j,0])
        players=[coord(ids[a][1],ids[a][2]) + [int(ids[a][3])] for a in actors]
        match=status(ref_at,r,tick)
        assignment=[position(ref_at(r["scene"],tick,name))for name in actors[:2]]
        frames.append(dict(players=players,ball=coord(*b[j,:2]),control=position(str(control[j])),
                           matchup=match,guards=assignment))
    assert frames
    people_info=[dict(id=a,side="A"if a in home else "B",number=str(people.get(a,"?")))for a in actors]
    return dict(game=k,home=g["home_team"]["name"],away=g["away_team"]["name"],category=section,
                period=r["scene"],remaining=round(r["gameClock"],2),offense=r["side"],
                direction=side[str(r["scene"])]*(1 if r["side"]=="A"else -1),
                frame0=int(t[left,0]),anchor=focus,index=i-left,actors=people_info,
                ref=r["ref"],switch=r["switch"],handlerCover=r["onDef"],bigCover=r["bigDef"],
                choice=y,oldGuard=position(y.get("guard")),newGuard=position(y.get("replacement")),frames=frames)


def gallery(docs):
    results={}
    order=("both","retained","missed","no","uncertain","moved","moving")
    for g,q,d,w,_ in docs:
        k=d["game"]
        arrays=None
        for r,y in sorted(pairs(d,w),key=lambda xy:xy[0]["t"]):
            section=selection(r,y)
            if not section or section in results:
                continue
            if arrays is None:
                m=load(source(k,"game_data.json"))
                people={str(p["playerId"]):p["jersey"]for s in ("homeTeam","awayTeam")for p in m[s]["players"]}
                ref_at=assignments(events(k)["matchups"])
                with np.load(TRACK/f"{k}.npz")as z,np.load(PRED/"full25"/f"{k}.npz")as ctrl:
                    arrays=z["t"],z["p"],z["b"],q["orient"],people,ref_at,ctrl["control"]
            results[section]=diagram(k,g,r,y,arrays,section)
        if len(results)==len(order):
            break
    assert set(order)==set(results)
    return [results[key]for key in order]


def collect():
    docs=list(documents())
    cells={k:tabulate(docs,k)for k in CELLS}
    base=cells["full25"]["totals"]["base"]
    detail=trace_summary(docs)
    comparisons=delays(docs,base["switch"]["ref"])
    assert detail["stages"][-1]["n"]==base["screen"]["tp"]and detail["aligned"]["n"]==base["switch"]["tp"]
    assert detail["aligned"]["n"]+detail["different"]["n"]==base["conditional"]["pred"]
    assert sum(r["hit"]for *_,d in docs for r in d["rows"])==base["switch"]["tp"]
    data=counts(q["counts"]for _,q,*_ in docs)
    assert data["detectedBall"]==0 and data["tracked"]==data["balls"]
    games=[dict(game=g["id"],date=g["date_time"][:10],home=g["home_team"]["name"],
                away=g["away_team"]["name"],periods=len(q["orient"]),score=q["score"],
                conditions={k:v["score"]["base"]for k,v in d["cells"].items()})for g,q,d,_,_ in docs]
    positions=counts({a:q["positions"][a]for a in ("passLocated","passCm")}for _,q,*_ in docs)
    points=sum(s["listed"]==s["computed"]for g in games for s in g["score"].values())
    return dict(games=games,stats=data,scores=points,positions=positions,
                geometry=counts(d["geometry"] for _,_,d,_,_ in docs),
                tables=counts(q["tables"]for _,q,*_ in docs),cells=cells,trace=detail,delays=comparisons,
                examples=gallery(docs),credit=(ACB.parent/"LICENSE").read_text())


def game_rows():
    for g,q,d,why,extra in documents():
        for key,cell in d["cells"].items():
            row=dict(game=g["id"],date=g["date_time"][:10],condition=key,home_id=g["home_team"]["id"],
                     away_id=g["away_team"]["id"],periods=len(q["orient"]),home=g["home_score"],
                     away=g["away_score"],calc_home=q["score"]["home"]["computed"],
                     calc_away=q["score"]["away"]["computed"],raw_frames=q["counts"]["frames"],
                     raw_ball_direct=q["counts"]["detectedBall"],raw_balls=q["counts"]["balls"],**cell["sampling"])
            row.update({"touch_"+k:v for k,v in cell["touches"].items()})
            for trial,batch in cell["score"].items():
                for name,values in batch.items():
                    for field in ("tp","pred","ref"):
                        row[f"{name}_{trial}_{field}"]=values[field]
            yield row


def screen_rows():
    for g,q,d,why,extra in documents():
        lookup={k:{r["ref"]:r for r in v["linked"]["screen"]}for k,v in d["cells"].items()}
        for r,y in pairs(d,why):
            row=dict(game=g["id"],quarter=r["scene"],event=r["ref"],frame=r["t"],clock_seconds=round(r["gameClock"],3),
                     side=r["side"],handler=r["id"],screener=r["to"],handler_def=r["onGuard"],screener_def=r["bigGuard"],
                     on_coverage=r["onDef"],big_coverage=r["bigDef"],direct=r["direct"],handoff=r["handoff"],area=r["position"],
                     reference_switch=r["switch"],full25_stage=y["stage"],full25_trials=y["attempts"],full25_end=y.get("end"),
                     trial_start=y.get("start"),trial_last=y.get("last"),guard_id=y.get("guard"),replacement_id=y.get("replacement"),
                     confirmed_matchup=y.get("at"),later_matchup=y.get("after"))
            for name,entries in lookup.items():
                z=entries.get(r["ref"],{})
                row.update({f"{name}_{field}":z.get(field)for field in ("t","known","switchAt")})
            yield row


def switch_rows():
    for g,q,d,why,extra in documents():
        for r in extra["rows"]:
            row=dict(game=g["id"],quarter=r["scene"],event=r["ref"],start=r["t"],switch_frame=r["known"],
                     handler=r["id"],screener=r["to"],old_guard=r["guard"],new_guard=r["other"],aligned=r["hit"])
            for wait,v in r["wait"].items():
                row.update({f"tick_{wait}_{key}":value for key,value in v.items()})
            yield row
