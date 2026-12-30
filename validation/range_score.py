"""Where do the same physically re-annotated passes disappear at each distance and rate?"""
from __future__ import annotations

from time import monotonic
import numpy as np

from common import HERE, OUT, file_hash, guard, load, save, rates
from feeds import BASE
from matchers import pair
import playback
import endpoint_labels as labels
import endpoint_score as assay
import range_replay as replay

TAG="fixed-ends"
STEPS=("visible","close","owner","touch","passed")
ARMS={10:"native",5:"first",25:"raw"}
SAMPLES=("from","t","both")


def version():
    return guard(TAG,[HERE/k for k in ("RANGE_TEST.md","ENDPOINTS.md","endpoint_labels.py","endpoint_score.py",
        "range_replay.py","range_score.py","matchers.py","feeds.py","playback.py","metrica12.py")])


def path(key):
    return OUT/TAG/(key+".json")


def signature(key,rev):
    return dict(program=rev,outcome=file_hash(assay.destination(key)),
                inputs={str(h):file_hash(replay.file(key,h))for h in replay.RATES})


def gather(t,period,xy,refs,stamp,actor):
    target=np.array([r[stamp]for r in refs])
    left=np.searchsorted(t,target-.6-assay.EPS)
    right=np.searchsorted(t,target+.6+assay.EPS,side="right")
    col=np.arange(max(1,int((right-left).max())))
    j=left[:,None]+col
    inside=j<right[:,None]
    j=np.minimum(j,len(t)-1)
    inside&=period[j]==np.array([r["scene"]for r in refs])[:,None]
    ids=np.array([r[actor]for r in refs])[:,None]
    dist=np.linalg.norm(xy[j,0]-xy[j,ids],axis=-1)
    known=inside&np.isfinite(dist)
    return j,ids,known,dist


def levels(sample,owners,contacts,radius):
    j,ids,known,dist=sample
    near=known&(dist<=radius+1.e-10)
    has=owners[j]==ids
    touch=contacts[j]==ids
    if np.any(known&has&~near) or np.any(touch&~has):
        raise ValueError("inconsistent contact or coordinate distance")
    mask=np.stack([m.any(axis=1)for m in (known,near,known&has,known&touch)])
    if np.any(mask[1:]&~mask[:-1]):
        raise ValueError("non-nested opportunities")
    return mask


def measure(items,refs,owner,contact,radius,views):
    matched=pair(items,refs,.6,times=assay.ENDS)
    base=rates(len(matched),len(items),len(refs))
    hit=np.zeros(len(refs),dtype=bool)
    hit[[j for _,j in matched]]=True
    starts,stops=(levels(q,owner,contact,radius) for q in views)
    both=starts&stops
    if np.any(hit&~both[-1]):
        raise ValueError("pass without both contacts")
    counts={}
    for k,stage in zip(SAMPLES,(starts,stops,both),strict=True):
        counts[k]=dict(zip(STEPS,stage.sum(axis=1).tolist()+[len(matched)],strict=True))
    return dict(**base,radius=radius,gates=counts,hits=np.flatnonzero(hit).tolist())


def compare(key,refs,original,hz,replay_revision):
    desc=replay.checked(key,hz,replay_revision)
    t,h,raw=playback.selected(load(BASE/(key+".json")),hz,False)
    xy=np.round(raw.astype("f8"),3)
    with np.load(replay.folder(key,hz),allow_pickle=False)as q:
        if not np.array_equal(t,q["t"])or not np.array_equal(h,q["period"]):
            raise ValueError("different sampling")
        owners,contacts=q["owners"],q["contacts"]
    views=[gather(t,h,xy,refs,field,actor)for field,actor in zip(assay.ENDS,("track","other"),strict=True)]
    result=[]
    for i,profile in enumerate(desc["results"]):
        r=measure(profile["passes"],refs,owners[i],contacts[i],profile["radius"],views)
        r.update(owners=profile["owners"],contacts=profile["contacts"])
        if i==desc["native"]or (hz==10 and r["radius"]==1.55):
            baseline=original["methods"][ARMS[hz] if i==desc["native"]else "wide"]
            if any(r[k]!=baseline[k]for k in ("tp","ref","pred","hits")):
                raise ValueError("changed outcome")
        result.append(r)
    for a,b in zip(result,result[1:]):
        if any(a["gates"]["both"][k]>b["gates"]["both"][k]for k in STEPS[:4]):
            raise ValueError("wider radius lost individual contacts")
    return dict(hz=hz,frames=len(t),native=desc["native"],results=result)


def score(key,rev,prior,base):
    sig=signature(key,rev)
    previous=assay.checked(key,base)
    refs,overview=labels.fetch(load(BASE/(key+".json")))
    if overview!=previous["source"]:
        raise ValueError("change of labels")
    groups={str(hz):compare(key,refs,previous,hz,prior)for hz in replay.RATES}
    if sig!=signature(key,rev):
        raise ValueError("different profiles")
    return dict(key=key,source=labels.group(key),signature=sig,cells=groups)


def checked(key,rev):
    q=load(path(key))
    if q["key"]!=key or q["signature"]!=signature(key,rev):
        raise ValueError("changed radius observation")
    return q


def main():
    begin=monotonic()
    rev,prior,base=version(),replay.version(),assay.version()
    if labels.KEYS!=replay.KEYS:
        raise ValueError("invalid game order")
    for k in labels.KEYS:
        if not path(k).is_file():
            save(path(k),score(k,rev,prior,base))
        r=checked(k,rev)
        print(k,{h:[q["tp"]for q in v["results"]]for h,v in r["cells"].items()},round(monotonic()-begin,1))


if __name__=="__main__":
    main()

