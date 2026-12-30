"""Use exact source images for joining the BaseballCV labeling tasks, never numeric file IDs alone."""
from __future__ import annotations

from collections import Counter,defaultdict
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

import numpy as np

from common import OUT,RAW,HERE,CACHE,file_hash,load,save,guard
import battery_run as phc
from matchers import assign
from tools.court_audit import _overlap

TAG="diamond-index"
FOLDER=RAW/"baseballcv"
Y=FOLDER/"baseball.zip"
C=FOLDER/"baseball_rubber_home_glove_COCO.zip"
PARTS=("test","val","train")
FILES={"roles":phc.ARCHIVE,"yolo":Y,"coco":C}
SIZES={"roles":4090,"yolo":5335,"coco":4089}
LABELS=["glove","homeplate","baseball","rubber"]
INDEX=CACHE/TAG/"index.json"


def hashes():
    src=load(OUT/"baseballcv-inputs.json")
    src.update(load(OUT/"battery-inputs.json"))
    result={}
    for name,path in FILES.items():
        r=src[str(path.relative_to(RAW))]
        digest=file_hash(path)
        if path.stat().st_size!=r["size"] or digest!=r["digest"]:
            raise ValueError("different archive")
        result[name]=digest
    return result


def split(k):
    return {"valid":"val"}.get(k,k)


def priority(row):
    return next(s for s in PARTS if any(x["split"]==s for x in row["sources"].values()))


def inventory(digest):
    seen=defaultdict(dict)
    for name,f in FILES.items():
        n=0
        with ZipFile(f)as z:
            for path in sorted(z.namelist()):
                if not path.endswith(".jpg"):
                    continue
                stage=split(path.split("/")[-3])
                sha=hashlib.sha256(z.read(path)).hexdigest()
                if stage not in PARTS or name in seen[sha]:
                    raise ValueError(("duplicate within collection",name,path))
                seen[sha][name]=dict(key=path,split=stage)
                n+=1
        if n!=SIZES[name]:
            raise ValueError("unexpected image count")
        print(name,n,len(seen),flush=True)
    entries=[]
    for sha,sources in sorted(seen.items()):
        names={Path(q["key"]).name for q in sources.values()}
        if len(names)!=1:
            raise ValueError("names vary")
        row=dict(sha=sha,name=names.pop(),sources=sources)
        row["split"]=priority(row)
        entries.append(row)
    if len(entries)!=5540 or sum("yolo"in e["sources"]and "coco"in e["sources"] for e in entries)!=3885:
        raise ValueError("expected overlap not verified by SHA-256")
    all_files=dict(digests=digest,parts=Counter(r["split"]for r in entries),records=entries)
    save(INDEX,all_files)
    return all_files


def bounded(b):
    x,y,w,h=b
    if not(w>0 and h>0 and min(x,y)>=-1e-5 and x+w<1.00001 and y+h<1.00001):
        raise ValueError("invalid normalized rectangle")
    return b


def yolo_boxes(z,name):
    boxes=[]
    raw=z.read(name.replace("/images/","/labels/").replace(".jpg",".txt"))
    for line in raw.decode().splitlines():
        if not line.strip():
            continue
        cls,u,v,w,h=map(float,line.split())
        if cls!=2:
            raise ValueError("not a ball annotation")
        boxes.append(bounded([u-w/2,v-h/2,w,h]))
    return boxes


def coco_boxes(z):
    output={}
    for part in PARTS:
        doc=json.loads(z.read(f"COCO_annotations/instances_{part}.json"))
        assert [c["name"] for c in sorted(doc["categories"],key=lambda r:r["id"])]==LABELS
        assert {c["id"] for c in doc["categories"]}==set(range(4))
        assert len({a["id"] for a in doc["annotations"]})==len(doc["annotations"])
        by_id={}
        for e in doc["images"]:
            if e["id"] in by_id or (e["width"],e["height"])!=(1280,720):
                raise ValueError("unexpected COCO resolution or ID")
            path=part+"/images/"+e["file_name"]
            if path in output or path not in z.NameToInfo:
                raise ValueError("unknown source photo")
            by_id[e["id"]]=path
            output[path]={k:[] for k in LABELS}
        for v in doc["annotations"]:
            assert v["iscrowd"]==0
            key=by_id[v["image_id"]]
            x,y,w,h=v["bbox"]
            output[key][LABELS[v["category_id"]]].append(bounded([x/1280,y/720,w/1280,h/720]))
    assert len(output)==SIZES["coco"]
    return output


def reconcile(entries):
    refs={}
    total=Counter()
    with ZipFile(C)as c, ZipFile(Y)as y:
        a=coco_boxes(c)
        for e in entries:
            d=e["sources"]
            labels=a.get(d.get("coco",{}).get("key"),{})
            yolo=yolo_boxes(y,d["yolo"]["key"])if "yolo"in d else []
            coco=labels.get("baseball",[])
            total.update({k:len(v) for k,v in labels.items()})
            total["yolo"]+=len(yolo)
            if ("coco"in d)!=bool(coco)or ("yolo"in d)!=bool(yolo):
                raise ValueError("missing ball")
            matches=None
            if yolo and coco:
                mat=np.abs(np.array(coco)[:,None]-yolo)*np.array([1280,720,1280,720])
                cost=np.max(mat,axis=2)
                matches=len(assign(np.where(cost<=1.,cost,np.inf)))
                total["paired"]+=matches
                total["agreement"]+=int(matches==len(yolo)==len(coco))
                total["joint"]+=1
            refs[e["sha"]]=dict(coco=labels,yolo=yolo,overlap=matches,boxes=coco or yolo)
    counts=Counter(q["split"] for q in entries if refs[q["sha"]]["boxes"])
    print("reference totals",dict(total),"parts",dict(counts),flush=True)
    save(CACHE/TAG/"annotations.json",refs)
    return dict(totals=total,parts=counts)


def records():
    return load(INDEX)["records"]


def labels():
    return load(CACHE/TAG/"annotations.json")


if __name__=="__main__":
    guard(TAG,[HERE/k for k in ("diamond_data.py","matchers.py","battery_run.py")])
    digests=hashes()
    doc=inventory(digests)
    result=reconcile(doc["records"])
    save(OUT/(TAG+".json"),dict(images=len(doc["records"]),digests=digests,**result))

