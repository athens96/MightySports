"""Score per-role and three-role visibility from BaseballCV PHC annotated photos."""
from __future__ import annotations

from collections import Counter,defaultdict
from zipfile import ZipFile
import numpy as np

from common import OUT,HERE,load,save,guard,rates,summarize
from tools.court_audit import _overlap
from matchers import assign
import battery_run as b

TAG="battery-results"
ROLES=b.ROLES
SIZES={"test":409,"val":409,"train":3272}
TRIPLES={"test":409,"val":407,"train":3266}


def label(key):
    return key.replace("/images/","/labels/").replace(".jpg",".txt")


def verify_labels(z,sets):
    raw=z.read("phc/phc/data.yaml").decode().strip().splitlines()
    if [v.strip()for v in raw[-3:]]!=["0: hitter","1: pitcher","2: catcher"]:
        raise ValueError("role mapping")
    extra="phc/phc/train/labels/0008637(1).txt"
    annotations={k for k in z.namelist()if k.endswith(".txt")}
    pairs={label(x)for group in sets.values()for x in group}
    if annotations-pairs!={extra}or pairs-annotations or z.read(extra)!=z.read(extra.replace("(1)","")):
        raise ValueError("unexpected orphan annotation")
    if {s:len(rows)for s,rows in sets.items()}!=SIZES:
        raise ValueError("different dataset")


def reference(z,key):
    items=[]
    for line in z.read(label(key)).decode().splitlines():
        if not line.strip():
            continue
        role,*values=line.split()
        x,y,w,h=map(float,values)
        if not(role in ("0","1","2")and w>0 and h>0 and w/2<=x<=1-w/2 and h/2<=y<=1-h/2):
            raise ValueError("malformed box")
        items.append([(x-w/2)*b.WIDTH,(y-h/2)*b.HEIGHT,w*b.WIDTH,h*b.HEIGHT,ROLES[int(role)]])
    if len({r[-1] for r in items})!=len(items):
        raise ValueError("ambiguous role")
    return sorted(items,key=lambda q:ROLES.index(q[-1]))


def assess(people,targets,raw=False):
    roles=np.array([r[4]for r in people],dtype=str)
    actual=np.array([r[4]for r in targets],dtype=str)
    p=np.asarray([q[:4]for q in people],float).reshape(-1,4)
    q=np.asarray([r[:4]for r in targets],float)
    iou=_overlap(p,q) if len(p)else np.zeros((0,len(q)))
    iou=np.clip(iou,0.,1.)
    centers=p[:,:2]+p[:,2:4]*.5
    edges=centers[:,None]-q[None,:,:2]
    inside=np.all((edges>=0)&(edges<=q[None,:,2:4]),axis=2)
    eligible=iou>=.5
    direct=roles[:,None]==actual[None]
    def match(ok):
        return {j:i for i,j in assign(np.where(ok,1-iou,np.inf))}
    located=match(eligible)
    if raw:
        return dict(positions=[str(actual[j])for j in sorted(located)],people=len(p))
    matched=match(eligible & direct)
    middle=match(inside & direct)
    details={}
    for k in ROLES:
        sel=np.flatnonzero(roles==k)
        rhs=np.flatnonzero(actual==k)
        j=int(rhs[0]) if len(rhs)else -1
        pred=int(len(sel))
        hits=int(j in matched)
        best=round(float(iou[sel,j].max()),6) if pred and j>=0 else None
        label=None if j<0 else (str(roles[located[j]]) if j in located else "missing")
        details[k]=dict(**rates(hits,pred,len(rhs)),center=int(j in middle),located=int(j in located),
                        named=label,iou=best)
    triple=len(q)==3
    return dict(by=details,allLocated=triple and len(located)==3,allNamed=triple and len(matched)==3,
                allCenter=triple and len(middle)==3,people=len(p))


def record(key,doc,targets):
    d=doc["result"]
    base=assess(d["whole"],targets,True)
    out={k:dict(view=d[k]["view"],sampled=d[k]["sampled"],**assess(d[k]["people"],targets))for k in b.ARMS}
    return dict(name=key.split("/")[-1],split=doc["split"],attributes=doc["attributes"],checked=doc["repeated"],
                field=d["field"],black=d["black"],triple=len(targets)==3,raw=base,**out)


def summarize_arm(rows,k):
    selected=[q[k]for q in rows]
    roles={}
    for role in ROLES:
        items=[q["by"][role]for q in selected]
        refs=[q["named"] for q in items if q["ref"]]
        labels=Counter(refs)
        roles[role]=dict(**summarize(items),center=sum(x["center"]for x in items),
            located=sum(x["located"]for x in items),raw=sum(role in q["raw"]["positions"]for q in rows),
            confusion=dict(labels))
    counts={key:sum(d[key]for d in selected)for key in ("sampled","allLocated","allNamed","allCenter")}
    if counts["allNamed"]>counts["allLocated"]:
        raise ValueError("all roles require three different localized people")
    return dict(**counts,roles=roles,views=dict(Counter(q["view"]for q in selected)),total=summarize(roles.values()))


def aggregate(rows):
    trios=[q for q in rows if q["triple"]]
    names=[(q["learned"]["allNamed"],q["rules"]["allNamed"])for q in trios]
    paired=Counter(names)
    d=dict(n=len(rows),trios=len(trios),allRaw=sum(len(q["raw"]["positions"])==3 for q in trios),
           checked=sum(r["checked"]for r in rows),field=sum(r["field"]for r in rows),
           black=sum(r["black"]for r in rows),both=paired[True,True],learnedOnly=paired[True,False],
           ruleOnly=paired[False,True],neither=paired[False,False])
    for k in b.ARMS:
        d[k]=summarize_arm(rows,k)
    if d["learned"]["allNamed"]!=d["both"]+d["learnedOnly"]or d["rules"]["allNamed"]!=d["both"]+d["ruleOnly"]:
        raise ValueError("triplet pairing")
    return d


def main():
    guard(TAG,[HERE/k for k in ("score_battery.py","battery.mjs","battery_run.py","BATTERY.md","matchers.py")]+[
               HERE.parent/"tools/court_audit.py"])
    rev=b.signature()
    digest=b.verified()
    data={}
    seen=defaultdict(list)
    with ZipFile(b.ARCHIVE)as z:
        groups=b.images(z)
        verify_labels(z,groups)
        for split,keys in groups.items():
            rows=[]
            for key in keys:
                raw=load(b.path(key))
                b.verify(raw,key,split,digest,rev)
                q=record(key,raw,reference(z,key))
                seen[q["attributes"]["digital"]].append(key)
                rows.append(q)
            data[split]=rows
    for split,rows in data.items():
        for q in rows:
            q["unique"]=len(seen[q["attributes"]["digital"]])==1
        group=aggregate(rows)
        unique=aggregate([q for q in rows if q["unique"]])
        if group["trios"]!=TRIPLES[split]or group["checked"]!=3:
            raise ValueError("wrong evaluation split")
        print(split,group["n"],group["trios"],unique["n"],group["allRaw"],group["learned"]["allLocated"],
              group["learned"]["allNamed"],group["rules"]["allNamed"],group["learned"]["total"],flush=True)
        save(OUT/TAG/(split+".json"),dict(split=split,total=group,unique=unique,records=rows))
    assert rev==b.signature()


if __name__=="__main__":
    main()

