"""Real app tactics in the frame's own coordinate system. Observe either label or prediction."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import json
import math
import subprocess
import time

from common import SOCCER,HERE,CACHE,guard,load,save,file_hash
import gs_source as source
import gs_reference as ref
import gs_match as match
import gs_run as app

TAG="gamestate-board"
ARMS=("V","B","S","X","SX")
FLOOR={"width":4,"depth":5}
BASE={"width":36,"depth":30}
RADIUS=3


def revision():
    return guard(TAG,[HERE/f for f in ("GAMESTATE_BOARD.md","GAMESTATE_SCORE.md","gs_board.mjs","gs_board.py",
        "gs_source.py","gs_match.py","gs_reference.py","gs_run.py")]+list((SOCCER/"web").glob("*.mjs")))


def path(mode,key,kind):
    return CACHE/TAG/mode/kind/(key+".json")


@contextmanager
def engine():
    command=["node",str(HERE/"gs_board.mjs"),str(SOCCER/"web")]
    with subprocess.Popen(command,text=True,encoding="utf8",stdin=subprocess.PIPE,stdout=subprocess.PIPE)as child:
        def inspect(key,frames):
            child.stdin.write(json.dumps(dict(key=key,frames=frames),allow_nan=False,separators=(",",":"))+"\n")
            child.stdin.flush()
            data=json.loads(child.stdout.readline())
            if (data["key"]!=key or len(data["observations"])!=len(frames) or data["limits"]!=[36,30,8]
                    or len(set(data["formations"]))!=12):
                raise ValueError("wrong app response")
            seen=set(data["formations"])
            for item,views in zip(frames,data["observations"],strict=True):
                f,left,hz=item
                teams=(left,"A" if left=="H"else"H")
                for view,team in zip(views,teams,strict=True):
                    reconcile(f,team,view,seen)
            return data["observations"]
        try:
            yield inspect
        finally:
            child.stdin.close()
            if child.wait(timeout=90):
                raise RuntimeError("formation process stopped")


def reconcile(frame,team,output,choices):
    people=[]
    if frame["state"]=="play" and frame["map"]:
        people=[p for p in frame["p"] if p[1]==team and p[2]=="player" and len(p)==9 and ref.on_pitch(p[7:])]
    if sorted(output["ids"])!=sorted(p[0]for p in people):
        raise ValueError("different people in shape")
    for key,ix in (("width",8),("depth",7)):
        if len(people)<2:
            if output[key] is not None:
                raise ValueError("width without pair")
            continue
        value=[p[ix]for p in people]
        if not math.isclose(max(value)-min(value),output[key],abs_tol=1e-7):
            raise ValueError("different pitch ranges")
    valid=len(people)==10 and output["width"]>=15 and output["depth"]>=12
    if ("top" in output)!=valid:
        raise ValueError("unexpected formation gate")
    if valid and (len(set(output["top"]))!=3 or not set(output["top"])<=choices
                  or not set(output["accepted"])<=choices or output["weak"]!=(output["mean"]>8)):
        raise ValueError("unknown formation")


def moment(t,players,state="play",mapped=True):
    return dict(t=t,scene=0,state=state,map=mapped,p=players,b=[],owner=None)


def reference_input(row,t,hz):
    players=[]
    if row["camera"]:
        for a in row["objects"]:
            if a["role"] not in match.PLAYERS or not ref.on_pitch(a["point"]):
                continue
            x,y,w,h=a["box"]
            side="H" if a["side"]=="left"else "A"
            role="keeper"if a["role"]=="goalkeeper"else"player"
            players.append([a["id"],side,role,x,y,x+w,y+h,*a["point"]])
    return [moment(t,players,mapped=row["camera"]),"H",hz]


def condition(frame,lookup,hz,arm):
    f=frame.observed
    if arm not in ARMS:
        raise ValueError("unknown stage")
    if arm=="V":
        return [moment(f["t"],f["p"],f["state"],f["map"]),lookup["left"],hz]
    rows=[]
    for a in frame.athletes:
        if not match.eligible(frame,a):
            continue
        found=frame.pairs.get(a["id"])
        if found is None:
            continue
        q=found.copy()
        if "S" in arm:
            q[1]=lookup[a["side"]]
            q[2]="player" if a["role"]=="player" else "keeper"
        if "X" in arm:
            q[7:]=a["point"]
        rows.append(q)
    mapped=True if "X"in arm else f["map"]
    return [moment(f["t"],rows,f["state"],mapped),lookup["left"],hz]


def signature(key,mode,split,kind,rev):
    return dict(source=file_hash(ref.path(key)),subset=split,engine=rev,clip=key,mode=mode,kind=kind,
                observed=None if kind=="labels" else file_hash(app.path(mode,key)))


def observe(game,hz,predict):
    batch=[reference_input(game["rows"][i],t,hz) for i,t in source.ticks(hz)]
    return {"R":predict(game["clip"]+"-R",batch)}


def evaluate(game,run,hz,predict):
    film=match.align(game,run)
    lookup,_=match.directions(film)
    observed={}
    for arm in ARMS:
        batch=[condition(t,lookup,hz,arm)for t in film]
        results=predict(game["clip"]+"-"+arm,batch)
        for row,frame in zip(results,film,strict=True):
            links={p[0]:truth_id for truth_id,p in frame.pairs.items()}
            for team in row:
                team["truth"]=[links.get(idx)for idx in team["ids"]]
        observed[arm]=results
    return observed


def read(mode,key,split,kind,rev):
    data=load(path(mode,key,kind))
    if data["version"]!=signature(key,mode,split,kind,rev):
        raise ValueError("different stage")
    expected={"R"} if kind=="labels"else set(ARMS)
    if set(data["scores"])!=expected or any(len(x)!=len(source.ticks(app.MODES[mode]))for x in data["scores"].values()):
        raise ValueError("incomplete score")
    return data["scores"]


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--stage",action="append",choices=("labels","video"))
    cli.add_argument("--mode",action="append",choices=app.MODES)
    cli.add_argument("--split",action="append",choices=source.SPLITS)
    opt=cli.parse_args()
    rev=revision()
    vr=ref.version()
    stages=opt.stage or ("labels","video")
    if "video" in stages:
        vm=app.version()
    start=time.monotonic()
    with engine()as predict:
        for subset in opt.split or source.SPLITS:
            with source.open_split(subset,False)as (_,clips,_):
                for key in clips:
                    game=ref.read(key,subset,vr)
                    for kind in stages:
                        for mode in opt.mode or app.MODES:
                            hz=app.MODES[mode]
                            f=path(mode,key,kind)
                            if not f.exists():
                                sig=signature(key,mode,subset,kind,rev)
                                if kind=="labels":
                                    grids=observe(game,hz,predict)
                                else:
                                    run=app.read(mode,key,subset,vm)
                                    grids=evaluate(game,run,hz,predict)
                                save(f,dict(version=sig,scores=grids))
                            grid=read(mode,key,subset,kind,rev)
                            numbers=[sum("top" in side for view in frames for side in view)for frames in grid.values()]
                            print(subset,key,mode,kind,numbers,round(time.monotonic()-start,2),flush=True)
    if revision()!=rev:
        raise RuntimeError("app changed while running")


if __name__=="__main__":
    main()

