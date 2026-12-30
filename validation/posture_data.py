"""Index two original pose releases and preserve the tracking clocks separately."""
from __future__ import annotations

from collections import Counter
from pathlib import Path
import json
import time
from zipfile import ZipFile

import numpy as np
from common import CACHE, HERE, OUT, RAW, file_hash, guard, load, save
from feeds import BASE, SKILL, build

KEYS=("1925299","1996435")
TAG="pose-data"
JOINTS=("nose","neck","lEye","rEye","lEar","rEar","lShoulder","rShoulder","lElbow","rElbow",
        "lWrist","rWrist","lThumb","rThumb","lPinky","rPinky","midHip","lHip","rHip","lKnee",
        "rKnee","lAnkle","rAnkle","lHeel","rHeel","lBigToe","rBigToe","lSmallToe","rSmallToe")
SLOT={name:i for i,name in enumerate(JOINTS)}
SHAPE=(len(JOINTS),4)
REPORT=OUT/TAG
STORE=CACHE/TAG
OPTIONAL=RAW/"skextra/data/bodypose"


def require(condition,msg):
    if not condition:
        raise ValueError(msg)


def version():
    return guard(TAG,[HERE/k for k in ("posture_data.py","POSE_INPUT.md","feeds.py","common.py")])


def sources(key):
    require(key in KEYS,"unknown game")
    name=f"raw/{key}.jsonl.zip"
    path=RAW/"posture"/name
    digest=file_hash(path)
    expected=load(OPTIONAL/"MANIFEST.json")["files"][name]
    entry=load(OUT/"posture-inputs.json")["posture/"+name]
    require(digest==entry["digest"]==expected["sha256"] and
            path.stat().st_size==entry["size"]==expected["size_bytes"],"different pose version")
    info=load(BASE/(key+".json"))
    require(info["pitch"]==[105,68] and info["rate"]==10,"pitch size")
    require(info["files"][key+"_match.json"]==file_hash(SKILL/(key+"_match.json")),"roster")
    mark=dict(key=key,code=version(),source=digest,roster=file_hash(BASE/(key+".json")),
              points=file_hash(BASE/(key+".npz")),manifest=file_hash(OPTIONAL/"MANIFEST.json"))
    return mark,info,path


def clock(value):
    if not value:
        return -1
    h,m,s=value.split(":")
    return 3600_000*int(h)+60000*int(m)+round(float(s)*1000)


def blob(key):
    return STORE/(key+".joints")


def index(key):
    return STORE/(key+".npz")


def batch(rows,stream,stats):
    if not rows:
        return
    arr=np.array(rows,dtype="<f4")
    require(arr.shape==(len(rows),*SHAPE),"joint shape")
    stats["invalid"]+=int((~np.isfinite(arr).all(axis=-1)).sum())
    stats["negative"]+=int((arr[:,:,3]<0).sum())
    arr.tofile(stream)
    rows.clear()


def per_frame(row,state,slots,buff,count,stats):
    f=row["frame"]
    p=row["period"]
    state["period"][f]=p or 0
    state["ms"][f]=clock(row["timestamp"])
    known=set()
    before=count
    for actor in row["player_data"]:
        idx=slots[actor["player_id"]]
        require(idx not in known,"duplicate person")
        known.add(idx)
        state["xy"][f,idx]=actor['x'],actor['y']
        seen=actor['is_detected']
        state["detection"][f,idx]=1 if seen is True else 0 if seen is False else -1
        state["present"][f,idx]=True
        parts=actor["joints"]
        if not parts:
            continue
        require(parts.keys()==SLOT.keys(),"joint keys")
        buff.append([(*parts[k]["xyz"],parts[k]["p90_mae_cm"]) for k in JOINTS])
        stats["jointWithoutFlag"]+=int(seen is not True)
        state["ix"][f,idx]=count
        count+=1
    b=row["ball_data"]
    if b and b.get("x") is not None:
        state["xy"][f,0]=b["x"],b["y"]
        state["detection"][f,0]=int(b.get("is_detected") is True)
        state["present"][f,0]=True
    stats["frames"]+=1
    stats["playerRows"]+=len(known)
    stats["populated"]+=int(count>before)
    return count


def create(key):
    start=time.monotonic()
    build(key)
    mark,info,source=sources(key)
    report=REPORT/(key+".json")
    if report.is_file():
        read(key)
        print("existing",key)
        return
    slots={int(p["key"]):i for i,p in enumerate(info["players"],1)}
    require(len(slots)==len(info["players"]),"duplicate roster")
    shape=(round(info["end"]*25)+4000,len(slots)+1)
    state=dict(period=np.zeros(shape[0],dtype="i1"),ms=np.full(shape[0],-1,dtype="<i4"),
        xy=np.full((*shape,2),np.nan,dtype="<f4"),detection=np.full(shape,-1,dtype="i1"),
        present=np.zeros(shape,dtype=bool),ix=np.full(shape,-1,dtype="<i4"))
    stats=Counter(invalid=0,negative=0,jointWithoutFlag=0)
    STORE.mkdir(parents=True,exist_ok=True)
    temp=blob(key).with_suffix(".partial")
    buf=[]
    count=0
    with ZipFile(source) as z,temp.open("wb") as out:
        name=key+".jsonl"
        require(z.namelist().count(name)==1 and z.getinfo(name).file_size<4_000_000_000,"unexpected archive")
        with z.open(name) as stream:
            for j,line in enumerate(stream):
                row=json.loads(line)
                require(row["frame"]==j and j<shape[0],"frame order")
                count=per_frame(row,state,slots,buf,count,stats)
                if j%500==0:
                    batch(buf,out,stats)
                if j%20000==19999:
                    print(key,j+1,count,round(time.monotonic()-start,2),flush=True)
        batch(buf,out,stats)
    n=stats["frames"]
    require(n>0 and count>0 and temp.stat().st_size==count*4*np.prod(SHAPE),"incomplete input")
    require(np.count_nonzero(state["ix"]>=0)==count,"missing joint index")
    stats["poses"]=count
    acc={k:v[:n]for k,v in state.items()}
    temp.replace(blob(key))
    tmp=index(key).with_suffix(".partial")
    with tmp.open("wb") as f:
        np.savez(f,**acc)
    tmp.replace(index(key))
    save(report,dict(mark=mark,stats=stats,poses=file_hash(blob(key)),index=file_hash(index(key))))
    print("saved",key,stats,round(time.monotonic()-start,2),flush=True)


def read(key):
    r=load(REPORT/(key+".json"))
    stamp,info,_=sources(key)
    require(r["mark"]==stamp and r["poses"]==file_hash(blob(key)) and
            r["index"]==file_hash(index(key)),"pose version changed")
    data=np.memmap(blob(key),dtype="<f4",mode="r",shape=(r["stats"]["poses"],*SHAPE))
    with np.load(index(key),allow_pickle=False) as z:
        index_data={k:z[k]for k in z}
    return info,index_data,data,r["stats"]


if __name__=="__main__":
    for match in KEYS:
        create(match)

