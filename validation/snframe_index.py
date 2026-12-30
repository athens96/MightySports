"""Index original and replay annotations independently of calibration frame order."""
from __future__ import annotations

from collections import Counter
import json
import re
import time
from urllib.parse import quote

import numpy as np

from common import OUT,CACHE,HERE,RAW,guard,file_hash,save,load
import camera_inventory as cam
from camera_inventory import require
from fetch import is_valid

TAG="marked-subjects"
ORIGIN="https://huggingface.co/datasets/SoccerNet/SN-Labels/resolve/8e01649fe968da9f541c91019b65b3028b2425fc/"
LIST=OUT/"snframes-inputs.json"
REPORT=OUT/TAG/"report.json"
VALID=("Player team left","Player team right","Goalkeeper team left","Goalkeeper team right")
SPORT=(*VALID,"Wall of players","Ball","Main referee","Side referee")
FIELDS=("position","half","width","height","gameID")
KINDS=("actions","replays")


def version():
    return guard(TAG,[HERE/f for f in ("SPATIAL_LABELS.md","snframe_index.py","camera_inventory.py","common.py","gs_source.py")])


def path(part):return CACHE/TAG/f"{part}.json"


def source():
    return {k:cam.document(k)for k in cam.GROUPS}


def signature(code):
    return dict(code=code,manifest=file_hash(LIST),index=file_hash(cam.INDEX),
       photos={k:file_hash(v)for k,v in source().items()})


def inputs(verify=True):
    table=load(LIST)
    require(len(table)==400 and sum(r["size"]for r in table.values())==253282733,"400 fixture files")
    for k,r in sorted(table.items()):
        f=RAW/k
        require((RAW/"snframes").resolve()in f.resolve().parents and k.startswith("snframes/")and
            f.name=="Labels-v3.json"and len(k.split("/"))==5 and r["url"]==ORIGIN+quote(k[9:])and
            r["size"]<=8_000_000,"published annotation path")
        if verify:require(is_valid(f,r["size"],r["digest"]),"same public label")
        yield k,load(f)


def parse(boxes,m):
    counts=Counter()
    bounds=[]
    for b in boxes:
        name=b["class"]
        counts[name]+=1
        if name not in SPORT:continue
        t=b["points"]
        x,y,u,v=[float(t[k])for k in ("x1","y1","x2","y2")]
        require(np.isfinite(x+y+u+v),"finite annotation")
        location=[x/m["width"]*960,y/m["height"]*540,u/m["width"]*960,v/m["height"]*540]
        bounds.append([name,*location])
    return bounds,counts


def key_of(m,slot):
    require(re.fullmatch(r"\d+(?:_\d+)?\.png",slot)and all(type(m[n])is int for n in FIELDS)and
        m["width"]>0 and m["height"]>0 and m["half"]in (1,2),"v3 image fields")
    return m["half"],m["position"],m.get("replayPosition",m["position"]),slot[:-4].split("_")[0]


def key_photo(meta):
    return meta["half"],meta["ms_time"],meta["replay_time"],meta["event_id"]


def labels(verify=True):
    counts=Counter()
    boxes=Counter()
    games=set()
    lookup={}
    for file,data in inputs(verify):
        top=data["GameMetadata"]
        loc=top["UrlLocal"]
        require(file==f"snframes/{loc}/Labels-v3.json","one game per file")
        league,season,game=loc.split("/")
        ids=set()
        for group in KINDS:
            require(top["num_"+group]==len(data[group])and sorted(top["list_"+group])==sorted(data[group]),"frame count")
            for slot,entry in data[group].items():
                m=entry["imageMetadata"]
                ix=key_of(m,slot)
                require(ix not in lookup and m["imageType"]==group[:-1]and m["set"]in cam.GROUPS and
                     ("replayPosition"in m)==(group=="replays")and m["localpath"]==loc,"unique camera frame")
                tag=m["set"],m["gameID"]
                ids.add(tag)
                b,c=parse(entry["bboxes"],m)
                boxes.update(c)
                counts[group]+=1
                counts["marked"]+=int(c["Wall of players"]>0)
                lookup[ix]=dict(group=group,origin=tag[0],slot=tag[1],day=game[2:10],league=league,season=season,
                    kind=m["label"],shown=m["visibility"],width=m["width"],height=m["height"],boxes=b,
                    lines=entry["lines"])
        require(len(ids)==1 and games.isdisjoint(ids),"game id is unique within split")
        games|=ids
    require(len(games)==400 and counts["actions"]==12764 and counts["replays"]==21222 and
        boxes["Wall of players"]==317 and boxes["Ball"]==26376,"published game totals")
    return lookup,dict(**counts,games=len(games),frames=len(lookup),classes=dict(boxes),
                       split=dict(Counter(k for k,i in games)))


def lines(row):
    traces={}
    for group in row["lines"]:
        points=np.array(group["points"],float).reshape(-1,2)
        require(len(points)>0 and np.isfinite(points).all(),"marked line endpoints")
        q=points*[960/row["width"],540/row["height"]]
        traces.setdefault(group["class"],[]).extend(q.tolist())
    return {k:np.asarray(v)for k,v in traces.items()}


def sheet(z,part,key):
    return {k:np.array([[p["x"]*960,p["y"]*540]for p in marks]).reshape(-1,2)
                for k,marks in cam.markings(z,part,key).items()if marks}


def distance(traces,target):
    shared=0
    supporting=0
    count=exact=close=0
    for label,x in traces.items():
        if label not in target:continue
        shared+=1
        d=np.sqrt(np.min(np.sum((x[:,None,:]-target[label])**2,axis=2),axis=1))
        count+=len(d)
        exact+=int((d<=.01).sum())
        close+=int((d<=8.).sum())
        supporting+=int(d.min()<=8.)
    return dict(names=len(traces),common=shared,supported=supporting,matched=int(supporting>=2),
             points=sum(len(z)for z in traces.values()),shared=count,exact=exact,near=close)


def prepare(part,lookup,rev,taken):
    photos=cam.read(part,rev)
    groups={}
    saved=[]
    with cam.archive(part)as z:
        data=json.loads(z.read(part+"/match_info.json"))
        markers={}
        for i,item in enumerate(photos):
            require(item["i"]==i,"ordered image")
            groups.setdefault(item["game"],[]).append(i)
            markers[i]=sheet(z,part,i)
        after={i:j for order in groups.values()for i,j in zip(order,order[1:]+order[:1],strict=True)}
        require(len(after)==len(photos)and sum(i==j for i,j in after.items())==sum(len(g)==1 for g in groups.values()),"other picture within game")
        for i,item in enumerate(photos):
            a=data[f"{i:05d}.jpg"]
            ix=key_photo(a)
            require(ix in lookup and ix not in taken,"match on clocks, half and local action ordinal")
            row=lookup[ix]
            require((row["league"],row["season"],row["day"])==(a["league"],a["season"],a["date"])and
                    (item["period"],item["base"],item["delay"],item["event"])==(ix[0],ix[1],ix[2]-ix[1],ix[3]),
                    "independent fixture fields and index")
            taken.add(ix)
            origin=(row["origin"],row["slot"])
            coords=lines(row)
            saved.append(dict(game=item["game"],i=i,source=list(origin),kind=row["kind"],image=row["group"],shown=row["shown"],
                  same=distance(coords,markers[i]),other=distance(coords,markers[after[i]]) if after[i]!=i else None,hash=item["hash"],boxes=row["boxes"]))
    return saved


def read(part,rev):
    result=load(REPORT)
    require(result["signature"]==signature(rev)and result["checks"][part]==file_hash(path(part)),"spatial index unchanged")
    data=load(path(part))
    require(len(data)==cam.GROUPS[part][0],"same photo coverage")
    return data


def combine(sets):
    ids={}
    groups={}
    for part,records in sets.items():
        for row in records:
            k=part,row["game"]
            j=tuple(row["source"])
            require(ids.setdefault(k,j)==j,"one annotation game per camera id")
            attr=groups.setdefault((part,j[0]),Counter())
            types=Counter(q[0]for q in row["boxes"])
            walls=types["Wall of players"]
            attr.update(games=0,n=1,actions=int(row["image"]=="actions"),walls=walls,marked=int(walls>0),
                 players=sum(types[q]for q in VALID),balls=types["Ball"],anchors=row["same"]["matched"],
                 shift=(row["other"]or {}).get("matched",0),rotated=int(bool(row["other"])),paired=int(bool(row["other"])and row["same"]["matched"]),points=row["same"]["points"],shared=row["same"]["shared"],
                 near=row["same"]["near"],exact=row["same"]["exact"])
    require(len(ids)==len(set(ids.values()))==399,"unique fixtures across camera splits")
    for (split,game),(orig,k)in ids.items():groups[split,orig]["games"]+=1
    require(sum(v["games"]for (a,b),v in groups.items()if a!=b)==91 and
            groups["test","test"]["games"]==54,"published split crosswalk")
    return [dict(part=k,origin=l,**q)for (k,l),q in groups.items()]


def run():
    start=time.monotonic()
    rev=version()
    inventory=cam.version()
    if not REPORT.exists():
        sig=signature(rev)
        lookup,raw=labels()
        actual={}
        taken=set()
        for part in cam.GROUPS:
            actual[part]=prepare(part,lookup,inventory,taken)
            print(part,len(actual[part]),round(time.monotonic()-start,1),flush=True)
        table=combine(actual)
        require(rev==version()and sig==signature(rev),"stable labels")
        for k,v in actual.items():save(path(k),v)
        save(REPORT,dict(signature=sig,original=raw,rows=table,checks={k:file_hash(path(k))for k in actual}))
    for row in load(REPORT)["rows"]:print(row,flush=True)
    require(combine({k:read(k,rev)for k in cam.GROUPS})==load(REPORT)["rows"],"crosswalk")


if __name__=="__main__":run()

