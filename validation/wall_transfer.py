"""Cross-source application of the frozen still image models to complete 30-second clips."""
from __future__ import annotations

from collections import Counter,defaultdict
import time
import cv2 as cv
import numpy as np

from common import HERE,OUT,CACHE,guard,save,load,file_hash
from wall_fit import cues,views,require
import wall_fit as fit
import gs_shots as labels

TAG="wall-transfer"
SERIES=CACHE/TAG/"vote-counts.json"
REPORT=OUT/TAG/"evaluation.json"
WINDOWS=(0,500,2000,5000)
STAGES=("raw","stable")
TIMES=np.array([i*40 for i,_ in views.src.ticks(6)],dtype="i8")
TYPES=dict(Corner="corner",Clearance="clear")
TYPES["Direct free-kick"]="direct"


def version():
    return guard(TAG,[HERE/q for q in ("SPATIAL_WALL.md","SPATIAL_INTERVALS.md","wall_transfer.py",
        "wall_fit.py","wall_image.py","wall_views.py","gs_shots.py","gs_source.py","common.py")])


def signature():
    return dict(code=version(),model=file_hash(fit.RESULT),views=views.version(),
        film={s:file_hash(views.summary("film-"+s))for s in views.src.SPLITS})


def stable(above,status):
    # Two or more threshold crossings in the last four contiguous live frames.
    # A non-live frame or camera change invalidates all earlier observations.
    result=np.zeros(len(above),bool)
    start=0
    for i,x in enumerate(status):
        if not x[1]:
            start=i+1
            continue
        if i and x[0]!=status[i-1,0]:start=i
        result[i]=np.sum(above[max(start,i-3):i+1])>=2
    return result


def bursts(above,status,times):
    total=0
    last=None
    for i,v in enumerate(above):
        if i and (status[i,0]!=status[i-1,0]or not status[i-1,1]):last=None
        if not status[i,1]:last=None
        if v:
            if last is None or times[i]-last>500:total+=1
            last=times[i]
    return total


def predict(models,d):
    status=d["status"]
    require(len(status)==len(TIMES),"all film samples")
    out={}
    for (arm,kind),(model,cut)in models.items():
        if kind=="wall":
            x=fit.votes(model,d[arm+"_samples"])
            _,score=fit.top(x,d[arm+"_offset"])
        else:
            score=fit.votes(model,d[arm+"_frames"])
        require(score.shape==TIMES.shape and np.all((score>=-1)&(score<=fit.TREES)),"photo scores")
        out[arm+"/"+kind]=dict(scores=score.tolist(),cut=cut)
    return dict(status=status.tolist(),scores=out)


def blind():
    sig=signature()
    if SERIES.exists():
        require(load(SERIES)["signature"]==sig,"frozen film test")
        return
    start=time.monotonic()
    trained=fit.read()
    models={}
    for arm,parameters in trained["arms"].items():
        for kind,settings in parameters.items():
            models[(arm,kind)]=(fit.load_model(arm,kind,settings),settings["point"]["cut"])
    observations={}
    for partition in sig["film"]:
        for key,data in views.read("film-"+partition,sig["views"]):
            require(key not in observations,"unique clip")
            observations[key]=predict(models,data)
            if len(observations)%20==0:print("scores",len(observations),round(time.monotonic()-start,2),flush=True)
    require(len(observations)==164 and sig==signature(),"complete blind run")
    save(SERIES,dict(signature=sig,clips=observations))


def window(times,centre,radius):
    if centre<0 or centre>=30000:return []
    distances=np.abs(times-centre)
    if radius==0:return [int(np.argmin(distances))]
    return np.flatnonzero(distances<=radius).tolist()


def measure(above,status,centre,radius,times,alarms):
    selected=window(times,centre,radius)
    late=window(times,centre+15000,radius)
    before=[i for i in selected if times[i]<=centre]
    require(selected,"anchor window")
    active=int(above[selected].sum())
    return Counter(n=1,frames=len(above),flags=int(above.sum()),count=alarms,react=int(above.any()),
        lateRef=int(bool(late)),late=int(above[late].any()),lateFrames=len(late),lateCalls=int(above[late].sum()),
        around=len(selected),fire=active,hit=int(active>0),priorFrames=len(before),prior=int(above[before].any()),
        ball=int(np.sum(status[selected,3])),live=int(np.sum(status[selected,1])),
        overlap=int(bool(late)and above[selected].any()and above[late].any()),
        compare=int(bool(late)and above[selected].any()))


def evaluate(clips,truth):
    require(set(clips)==set(truth),"same clips at scoring")
    events=Counter()
    counts=defaultdict(Counter)
    linked=defaultdict(Counter)
    games=sorted(set(row["game"]for row in truth.values()))
    for key,d in clips.items():
        info=truth[key]
        game=games.index(info["game"])+1
        centre=round(info["anchor"]*1000)
        gold=TYPES.get(info["action"],"other")
        if gold!="other":require(6000<=centre<7000 and info["shown"],"main event in same second")
        events[gold]+=1
        status=np.asarray(d["status"],int)
        for run,details in d["scores"].items():
            arm,kind=run.split("/")
            above=np.asarray(details["scores"],"i4")>=details["cut"]
            fixed=stable(above,status)
            require(np.array_equal(fixed[:90],stable(above[:90],status[:90])),"no future votes")
            for stage,on in zip(STAGES,(above,fixed),strict=True):
                alarms=bursts(on,status,TIMES)
                for delta in WINDOWS:
                    z=measure(on,status,centre,delta,TIMES,alarms)
                    counts[(arm,kind,stage,gold,delta)].update(z)
                    if delta==2000:linked[(arm,kind,stage,gold,game)].update(z)
    require(events=={"corner":17,"direct":16,"clear":18,"other":113}and len(games)==9,"nine source game IDs")
    rows=[dict(model=a,kind=b,stage=c,group=d,window=e,**v)for (a,b,c,d,e),v in sorted(counts.items())]
    pairs=[dict(model=a,kind=b,stage=c,group=d,game=e,**v)for (a,b,c,d,e),v in sorted(linked.items())]
    return dict(rows=rows,pairs=pairs,events=events,games=len(games))


def inputs():
    return dict(run=signature(),outputs=file_hash(SERIES),reference=labels.revision(),
                anchors=file_hash(OUT/labels.TAG/"standard.json"))


def read():
    doc=load(REPORT)
    require(inputs()==doc["inputs"],"linked standard clips")
    result=doc["result"]
    size=len(cues.VARIANTS)*len(cues.SHOTS)*len(STAGES)*4*len(WINDOWS)
    require(len(result["rows"])==size,"all transfer windows")
    games=defaultdict(Counter)
    for r in result["pairs"]:
        games[(r["model"],r["kind"],r["stage"],r["group"])].update(
                {k:v for k,v in r.items()if k not in ("model","kind","stage","group","game")})
    for r in result["rows"]:
        require(r["hit"]<=r["react"]<=r["n"]==result["events"][r["group"]]and
              r["prior"]<=r["hit"]<=r["fire"]<=r["around"]and r["count"]<=r["flags"]<=r["frames"]
              and r["frames"]==180*r["n"]and r["overlap"]<=r["compare"]<=r["hit"]and
              r["overlap"]<=r["late"]<=r["lateRef"]<=r["n"],"film bounds")
        if r["window"]==2000:
            summary=games[(r["model"],r["kind"],r["stage"],r["group"])]
            require(all(r[k]==v for k,v in summary.items()),"aggregated film counts")
    return result


def main():
    cv.setNumThreads(1)
    blind()
    if not REPORT.exists():
        sig=inputs()
        result=evaluate(load(SERIES)["clips"],labels.data("standard",sig["reference"]))
        require(sig==inputs(),"unchanged inputs")
        save(REPORT,dict(inputs=sig,result=result))
    for r in read()["rows"]:
        if r["window"]==2000 and r["group"]in TYPES.values():
            print(*(r[k]for k in ("model","kind","stage","group","hit","n","late","lateRef","count")))


if __name__=="__main__":main()

