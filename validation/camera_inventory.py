"""Pin SoccerNet stills and reconcile line dictionaries, replay clocks and original fixtures."""
from __future__ import annotations

from collections import Counter,defaultdict
from contextlib import contextmanager
from hashlib import sha256
import io
import json
import math
import re
from zipfile import ZipFile

import cv2 as cv
import numpy as np
from PIL import Image

from common import HERE,OUT,RAW,CACHE,guard,load,save,file_hash
from fetch import is_valid
from gs_source import bounded

TAG="mark-index"
GROUPS={"train":(16463,290),"valid":(3212,55),"test":(3141,54)}
PUBLIC=RAW/"pnl-layout/inference/inference_3D/inference_sn23"
SOURCE=OUT/"calmarks-inputs.json"
INDEX=OUT/TAG/"inventory.json"


def require(test,why):
    if not test:raise ValueError("SoccerNet calibration: "+str(why))


def version():
    return guard(TAG,[HERE/f for f in ("CAMERA_INPUT.md","camera_inventory.py","gs_source.py")])


def document(split):
    require(split in GROUPS,"subset")
    return CACHE/TAG/(split+".json")


def record(split):
    f="calmarks/"+split+".zip"
    return RAW/f,load(SOURCE)[f]


@contextmanager
def archive(split,verify=False):
    path,q=record(split)
    require(path.stat().st_size==q["size"] and (not verify or file_hash(path)==q["digest"]),"archive source")
    with ZipFile(path)as z:
        names={f"{split}/{i:05d}.{suffix}" for i in range(GROUPS[split][0])for suffix in ("jpg","json")}
        names|={split+"/match_info.json",split+"/per_match_info.json"}
        require(set(z.namelist())==names|{split+"/"}and len(z.namelist())==len(names)+1,"inventory files")
        yield z


def image_bytes(z,split,i):
    return bounded(z,f"{split}/{i:05d}.jpg",2*1024*1024)


def input_image(z,split,item):
    data=image_bytes(z,split,item["i"])
    require(sha256(data).hexdigest()==item["hash"],"JPEG fidelity")
    bgr=cv.imdecode(np.frombuffer(data,dtype=np.uint8),cv.IMREAD_COLOR)
    require(bgr is not None and bgr.shape==(540,960,3),"input size")
    return bgr


def markings(z,split,i):
    return json.loads(bounded(z,f"{split}/{i:05d}.json",500_000))


def context(league,season,match,day):
    return "-".join((league,season,match,day))


def labels(z,split):
    main,grouped=[json.loads(bounded(z,split+"/"+s+".json",8_000_000))for s in ("match_info","per_match_info")]
    require((len(main),len(grouped))==GROUPS[split],"game counts")
    found={}
    for uid,players in grouped.items():
        for img,a in players.items():
            row=main[img]
            require(img not in found and re.fullmatch(r"[0-9]{5}\.jpg",img),"double record")
            require(a=={k:row[k]for k in ("ms_time","replay_time","half","event_id")} and
                    context(row["league"],row["season"],row["match"],row["date"])==uid,
                    "disagreed indexes")
            require(row["half"]in (1,2) and type(row["replay_time"])is int and type(row["ms_time"])is int,
                    "clock unit")
            found[img]=uid
    require(set(found)==set(main),"coverage")
    return main,found


def key(split,i):
    return f"{split}/{i:05d}"


def read(split,code):
    x=load(document(split))
    info=load(INDEX)
    require(info["version"]==code and info["checks"][split]==file_hash(document(split)) and
            x["source"]==record(split)[1]["digest"] and len(x["files"])==GROUPS[split][0],"stills index")
    return x["files"]


def peers():
    for name,record in load(OUT/"pnl-layout-inputs.json").items():
        require(is_valid(RAW/name,record["size"],record["digest"]),"model dictionary source")
    with ZipFile(PUBLIC/"test_pred.zip")as f:
        ids=sorted(int(q[7:12])for q in f.namelist()if re.fullmatch("camera_[0-9]{5}"+r"\.json",q))
        require(len(ids)==len(set(ids))==30 and len(f.namelist())==30,"published camera example")
    return ids


def inspect(z,split,reference,seen,fixtures):
    main,buckets=labels(z,split)
    games=sorted(set(buckets.values()))
    require(not fixtures&set(games),"game reused in another split")
    fixtures.update(games)
    tags={g:f"{split[0]}{i+1:03d}"for i,g in enumerate(games)}
    events=defaultdict(list)
    files=[]
    total=Counter()
    frequencies=Counter()
    lower=1.
    upper=0.
    for i in range(GROUPS[split][0]):
        img=f"{i:05d}.jpg"
        data=image_bytes(z,split,i)
        with Image.open(io.BytesIO(data))as pic:
            require(pic.size==(960,540)and pic.format=="JPEG","native dimensions")
            pic.verify()
        signature=sha256(data).hexdigest()
        total["repeat"]+=int(bool(seen[signature]))
        total["cross"]+=int(bool(seen[signature]-{split}))
        seen[signature].add(split)
        m=main[img]
        game=tags[buckets[img]]
        event=(game,m["half"],m["event_id"],m["ms_time"])
        delay=m["replay_time"]-m["ms_time"]
        role="earlier"if delay<0 else"later"if delay>0 else"same"
        total[role]+=1
        events[event].append(role)
        annotations=markings(z,split,i)
        if split=="test":
            alternate=json.loads(bounded(reference,f"{i:05d}.json",500_000))
            total["externalEqual"]+=int(alternate==annotations)
        total["empty"]+=int(not annotations)
        lines=0
        for label,chain in annotations.items():
            frequencies[label.strip()]+=1
            total["marks"]+=1
            usable=True
            for p in chain:
                x,y=p["x"],p["y"]
                require(math.isfinite(x)and math.isfinite(y),"invalid line")
                lower=min(x,y,lower)
                upper=max(x,y,upper)
                total["points"]+=1
                inside=0<=x<=1 and 0<=y<=1
                total["outside"]+=int(not inside)
                usable=usable and inside
            if not chain:
                total["missing"]+=1
            if len(chain)>=2 and usable:
                lines+=1
        files.append(dict(i=i,hash=signature,game=game,league=m["league"],period=m["half"],
                          event=str(m["event_id"]),base=m["ms_time"],delay=delay,role=role,lines=lines))
    total["n"]=len(files)
    total["games"]=len(games)
    total["events"]=len(events)
    total["paired"]=sum(r.count("same")==1 and "later"in r for r in events.values())
    total["manyOriginal"]=sum(r.count("same")>1 for r in events.values())
    total["orphan"]=sum("same"not in r for r in events.values())
    total["leagues"]=len(set(f["league"]for f in files))
    require(total["n"]==total["same"]+total["later"]+total["earlier"],"exposure")
    return files,dict(counts=total,lines=frequencies,range=[lower,upper])


def run():
    code=version()
    subset=peers()
    content={}
    episodes=set()
    duplicates=defaultdict(set)
    with ZipFile(PUBLIC/"test.zip")as reference:
        require(len(reference.namelist())==GROUPS["test"][0],"published marks")
        for split in GROUPS:
            with archive(split,True)as z:
                files,report=inspect(z,split,reference,duplicates,episodes)
                content[split]=report
                print(split,report["counts"],report["range"],flush=True)
                save(document(split),dict(source=record(split)[1]["digest"],files=files))
    require(len(episodes)==399,"fixture count")
    save(INDEX,dict(version=code,comparison=subset,groups=content,unique=len(duplicates),
                    checks={s:file_hash(document(s))for s in GROUPS}))


if __name__=="__main__":
    run()

