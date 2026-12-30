"""Measure activity and team changes from positional data only (net diagnostic excepted)."""
from __future__ import annotations
import gc
import json
import math
import subprocess
import tempfile

import numpy as np

from common import HERE,SOCCER,load,save,guard,file_hash
from groningen import BOX,INDEX,MARKS
from coordinate_match import identified
from football.possession import CoordinateLog,contact_radius
from playback import record

OUTPUT=BOX/"output"
RATES=(10,5)
WEB_FILES=("match","tactics","transitions","ball","control-review","progression","runs","lineup","pose","coverage")


def side(group):
    return "H"if group==1 else "A"


def frames(index,h,hz,mask=None,limit=None):
    if hz not in RATES or h not in (1,2):
        raise ValueError("unsupported rate or half")
    ix=np.flatnonzero(index["half"]==h)[::10//hz][:limit]
    origin=index["tick"][ix[0]]
    times=((index["tick"][ix]-origin)/1000).tolist()
    coords=index["xy"][ix].round(3)
    roster=[(int(k),side(g),"player") for k,g in zip(index["ids"],index["team"],strict=True)]
    radius=contact_radius(hz)
    for i,t,xy in zip(ix,times,coords,strict=True):
        players=[]
        for who,(x,y)in zip(roster,xy[1:].tolist(),strict=True):
            if math.isfinite(x):
                a,b=round(x*10),round(y*10)
                players.append([*who,a-4,b-13,a+4,b,x,y])
        ball=xy[0].tolist()
        live=mask is None or mask[i]
        owner=identified(players,ball,radius,margin=.25)if live else None
        yield dict(t=t,period="전반"if h==1 else"후반",scene=h,state="play"if live else"off",
                   map=True,calibrated=True,p=players,owner=owner,
                   b=[round(ball[0]*10,1),round(ball[1]*10,1),1,"coordinates",*ball])


def replay(index,h,hz,mask=None,limit=None):
    rows=list(frames(index,h,hz,mask,limit))
    events=[]
    if mask is None:
        play=CoordinateLog(hz)
        for f in rows:
            play.step(f)
        events=[dict(e,id=f"g{h}-{i}")for i,e in enumerate(play.events)]
    data=record(dict(title="Groningen",directions=[1,1]),hz,rows,events)
    data["onlyDistance"]=mask is not None
    with tempfile.TemporaryFile(dir=BOX)as stream:
        stream.write(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode())
        stream.seek(0)
        output=json.loads(subprocess.check_output(
            ["node",str(HERE/"groningen_runner.mjs"),str(SOCCER/"web")],stdin=stream,timeout=600))
    assert all(z["goal"]==5 and z["scene"]==h and z["t"]<=z["known"]for z in output["changes"])
    return dict(condition="live"if mask is not None else "gross",rate=hz,half=h,
                ticks=len(rows),owners=[]if mask is not None else [f["owner"]for f in rows],
                losses=[dict(id=r["id"],scene=h,side="H"if r["side"]=="A"else"A",
                             t=r["t"],known=r["known"])for r in events if r["type"]=="turnover"],
                **output)


def destination(hz,h,live):
    return OUTPUT/f"{hz}-{h}-{'live' if live else 'gross'}.json"


def run():
    version=guard("groningen-replay",[SOCCER/f"web/{name}.mjs"for name in WEB_FILES]+[
        SOCCER/"tools/coordinate_match.py",SOCCER/"src/football/possession.py",SOCCER/"src/football/game.py",
        HERE/"playback.py",HERE/"groningen_replay.py",HERE/"groningen_runner.mjs",HERE/"GRONINGEN.md"])
    with np.load(INDEX)as f:
        a=dict(f)
    for live in (False,True):
        mask=None
        if live:
            # A diagnostic: only the in-play mask, never a team or a transition label.
            with np.load(MARKS)as reference:
                mask=reference["phase"][:,0]!=6
        digests=[file_hash(INDEX)]+([file_hash(MARKS)]if live else [])
        for hz in RATES:
            for h in (1,2):
                path=destination(hz,h,live)
                if path.exists():
                    before=load(path)
                    assert before["version"]==version and before["digests"]==digests
                    continue
                print("start",path.name,flush=True)
                q=replay(a,h,hz,mask)
                save(path,dict(version=version,digests=digests,**q))
                print("done",path.name,q["ticks"],len(q["entire"]["people"]),
                      len(q["changes"]),len(q["slices"]),flush=True)
                del q
                gc.collect()


if __name__=="__main__":
    run()
