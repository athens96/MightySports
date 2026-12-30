"""First two Metrica CSV feeds, independent of the event CSV. Reuse the installed replay."""
from __future__ import annotations

import csv
from pathlib import Path
import re
import time

import numpy as np

from common import HERE, RAW, file_hash, load, save
from feeds import BASE
import playback
import pass_grid as grid
import pass_motion as motion

KEYS=("M1","M2")
TEAMS={"Home":"H","Away":"A"}
ROWS={"M1":145006,"M2":141156}


def location(key,part):
    if key not in KEYS or part not in ("EventsData","TrackingData_Home_Team","TrackingData_Away_Team"):
        raise ValueError("unknown CSV")
    name="Sample_Game_"+key[-1]
    return RAW/"metrica12/data"/name/(name+"_Raw"+part+".csv")


def identifier(value):
    m=re.fullmatch(r"Player ?([1-9][0-9]*)",value)
    if not m:
        raise ValueError("invalid player tag")
    return int(m[1])


def source_file(key,label):
    return location(key,"TrackingData_"+label+"_Team")


def convert(key,label):
    path=source_file(key,label)
    with path.open(encoding="utf8",newline="")as stream:
        reader=csv.reader(stream)
        teams,shirts,head=[next(reader)for _ in range(3)]
    if not (len(teams)==len(shirts)==len(head) and head[:3]==["Period","Frame","Time [s]"]
            and head[-2:]==["Ball",""] and len(head)%2==1 and not any(head[4::2])):
        raise ValueError("CSV header changed")
    players=[]
    for i in range(3,len(head)-2,2):
        num=identifier(head[i])
        if num!=int(shirts[i]) or label!=teams[i]:
            raise ValueError("cross-team column")
        # Files start with the player covering the goal in both halves.
        # No role is read from the event log.
        players.append(dict(number=num,key=f"Player{num}",side=TEAMS[label],keeper=i==3))
    table=np.loadtxt(path,delimiter=",",skiprows=3,dtype=np.float64)
    n=ROWS[key]
    if table.shape!=(n,len(head)) or np.any(np.isinf(table)):
        raise ValueError("bad coordinate table")
    half,frame,t=table[:,:3].T
    if (set(half)!={1.,2.} or (np.diff(half)<0).any()
            or not np.array_equal(frame,np.arange(1,n+1)) or (np.abs(t*25-frame)>1.e-6).any()):
        raise ValueError("camera timebase")
    xy=table[:,3:].reshape(n,-1,2)*np.array([105.,68.])
    if not np.array_equal(np.isnan(xy[:,:,0]),np.isnan(xy[:,:,1])):
        raise ValueError("one-dimensional measurement")
    count=np.sum(np.isfinite(xy[:,:-1,0]),axis=1)
    if not set(count)<={11,12}:
        raise ValueError("bad substitution group")
    return half.astype("i1"),t,xy,players,np.flatnonzero(count>11).tolist()


def align(home,away):
    h,t,x,ps,extra=home
    ha,ta,y,qs,more=away
    if not np.array_equal(h,ha) or not np.array_equal(t,ta) or not np.array_equal(x[:,-1],y[:,-1],equal_nan=True):
        raise ValueError("different clocks or ball measurements")
    players=ps+qs
    if len({p["key"]for p in players})!=len(players):
        raise ValueError("ambiguous shirt")
    dirs=[]
    for half in (1,2):
        a,b=(float(np.nanmedian(v[h==half,0,0][:125]))for v in (x,y))
        if (a-52.5)*(b-52.5)>=0 or abs(a-b)<40:
            raise ValueError("orientation during first 5 s")
        dirs.append(1 if a<b else -1)
    if sum(dirs):
        raise ValueError("teams did not change ends")
    # Retain all provider columns on transition frames. Never choose
    # players using the pass reference or manufacture missing ball positions.
    data=np.concatenate([x[:,[-1]],x[:,:-1],y[:,:-1]],axis=1)
    return h,t,data,dict(players=players,directions=dirs,extra={"H":extra,"A":more},
                  ballObserved=int(np.isfinite(data[:,0,0]).sum()))


def prepare(key):
    desc=BASE/(key+".json")
    target=BASE/(key+".npz")
    paths=[source_file(key,team)for team in TEAMS]
    files={p.name:file_hash(p)for p in paths}
    rev=file_hash(Path(__file__))
    if desc.is_file()and target.is_file():
        doc=load(desc)
        if doc["files"]!=files or doc["adapter"]!=rev or doc["digest"]!=file_hash(target):
            raise ValueError("different CSV inputs or adapter")
        return doc
    h,t,data,details=align(*(convert(key,s)for s in TEAMS))
    BASE.mkdir(parents=True,exist_ok=True)
    temp=target.with_suffix(".temp")
    with temp.open("wb")as stream:
        np.savez(stream,t=t,period=h,xy=data.astype("f4"))
    temp.replace(target)
    if files!={p.name:file_hash(p)for p in paths}:
        raise ValueError("CSV changed during normalization")
    out=dict(key=key,source="metrica",title="Metrica Sports · "+key,rate=25,files=files,adapter=rev,
             digest=file_hash(target),frames=len(t),halves=[int(np.sum(h==q))for q in (1,2)],
             end=float(t[-1]),pitch=[105.,68.],**details)
    save(desc,out)
    return out


def run():
    start=time.monotonic()
    for key in KEYS:
        doc=prepare(key)
        print(key,doc["frames"],doc["ballObserved"],doc["directions"],doc["extra"],flush=True)
    version=playback.versions()
    clock=grid.version()
    speed=motion.version()
    for key in KEYS:
        for hz in (10,5,25):
            playback.predict(key,hz,False,version)
        seen=False
        out=grid.destination(key,seen)
        if not out.is_file():
            save(out,grid.replay(key,seen,clock,version))
        grid.read(key,seen,clock)
        out=motion.target(key,seen)
        if not out.is_file():
            save(out,motion.replay(key,seen,speed,clock))
        doc=motion.read(key,seen,speed)
        print("checked",key,len(doc["runs"]["long"]["passes"]),round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    run()

