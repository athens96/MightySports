"""Lock geometry thresholds to the older tournaments before applying them to 2021."""
from __future__ import annotations

from collections import Counter
import numpy as np

from common import OUT, HERE, guard, load, save, file_hash
import hawk_geometry as g
import hawk_trace as h
import hawk_symbols as extra

TAG="hawk-compare"
TRAIN="hawk-settings"
FILE=OUT/TRAIN/"thresholds.json"
BUCKETS=h.MAIN


def version():
    return guard(TAG,[HERE/q for q in ("COURT_RULES.md","COURT_TRACE.md","COURT_SYMBOLS.md","hawk_trace.py",
          "hawk_symbols.py","hawk_compare.py","hawk_geometry.py","hawk_app.mjs")]+[g.TENNIS,g.GEO])


def sources():
    guide,rev,model,ids=h.records()
    amend=extra.version()
    datasets={}
    for k,t in sorted(ids.items()):
        d=h.checked(k,t,guide,rev)
        additional=extra.checked(k,amend)if d["counts"].get("paired")else None
        datasets[k]=d,additional
    if len(datasets)!=BUCKETS or sum(bool(s)for d,s in datasets.values())!=extra.SIZE:
        raise ValueError("changed tennis intersection")
    return datasets


def path(k):
    return OUT/TAG/(k+".json")


def signature(k,code):
    return dict(key=k,source=file_hash(h.path(k)),symbol=file_hash(extra.path(k))if extra.path(k).exists()else None,code=code)


def training_signature(all_games,code):
    return dict(fit=[signature(k,code)for k,(d,_)in all_games.items()if d["year"]in g.TRAIN],excluded=g.TEST)


def accuracy(y,pred):
    if not set(y)=={1,2,3}:
        raise ValueError("missing calibration class")
    counts=[int(np.sum((y==label)&(pred==label)))for label in (1,2,3)]
    return float(np.mean([v/np.sum(y==i)for i,v in enumerate(counts,1)]))


def select(choices):
    # Balanced recall first, then smallest deviation from untrained court boundaries.
    if not choices:
        raise ValueError("empty sweep")
    return min(choices,key=lambda p:(-p[0],p[1],p[2]))


def optimize(older,tables):
    if not len(older) or set(d["year"]for d,_ in older)!=set(g.TRAIN)or len(older)!=len(tables):
        raise ValueError("training year violation")
    a=np.vstack([t["service"]for t in tables])
    r=np.vstack([t["rally"]for t in tables])
    zone=(a[:,7]>0)&(a[:,8]>0)
    y=g.as_code(a[zone,8]-3)
    widths=a[zone,5]
    candidates=[]
    for j in range(10,41):
        for k in range(42,79):
            x,w=j/20,k/20
            acc=accuracy(y,g.service(widths,x,w))
            candidates.append((acc,abs(x-g.BODY)+abs(w-g.WIDE),[x,w]))
    a0,_,serve=select(candidates)
    center=[]
    mask=r[:,-2]>0
    rays=g.normalize(r[mask,2],g.base(r[mask]))
    labels=g.as_code(r[mask,-2])
    for j in range(8,63):
        t=j/20
        center.append((accuracy(labels,g.sides(rays,t)),abs(t-g.CENTER),t))
    a1,_,cut=select(center)
    return dict(serve=serve,center=cut,measures=[a0,a1],sizes=[len(candidates),len(center)],
                support=[len(y),len(labels)])


def fit(existing,code):
    sig=training_signature(existing,code)
    older=[existing[d["key"]]for d in sig["fit"]]
    if len(older)!=426 or sum(bool(v)for d,v in older)!=82:
        raise ValueError("unexpected training universe")
    tables,calls,probes=g.inputs(older)
    assumptions=optimize(older,tables)
    counts={task:Counter()for task in g.TASKS}
    for table in tables:
        for name,parts in g.run(table,assumptions).items():
            counts[name].update(map(int,parts["all"][0]))
    popular={name:min(block,key=lambda k:(-block[k],k))for name,block in counts.items()}
    result=dict(signature=sig,majority=popular,calls=calls,probes=probes,settings=assumptions)
    if FILE.exists():
        if result!=load(FILE):
            raise ValueError("calibration cannot be reproduced")
    else:
        save(FILE,result)
    return result


def settings(existing,code):
    record=load(FILE)
    if record["signature"]!=training_signature(existing,code):
        raise ValueError("changed fit data")
    return record


def classify(y,pred,classes):
    if (len(y)!=len(pred) or (y<1).any()or (y>classes).any()or (pred<0).any()or (pred>classes).any()):
        raise ValueError("unknown geometry class")
    cells=(y-1)*(classes+1)+pred
    values=np.bincount(cells,minlength=(classes+1)*classes).reshape(classes,classes+1)
    if values.sum()!=len(y):
        raise ValueError("lost decision")
    return values.tolist()


def report(task,y,preds,constant):
    names={**preds,"majority":np.full_like(y,constant)}
    classes=g.EXPECTED[task]
    baseline=names[g.PRIMARY[task]]==y
    methods={}
    for k,v in names.items():
        hits=v==y
        if classes==3 and np.any(v==0):
            raise ValueError("unexplained abstention")
        methods[k]=dict(matrix=classify(y,v,classes),gain=int((hits&~baseline).sum()),
            loss=int((baseline&~hits).sum()),same=int((baseline&hits).sum()),neither=int((~baseline&~hits).sum()))
    return dict(n=len(y),methods=methods)


def project(table,rules):
    answer=g.run(table,rules["settings"])
    packed={}
    for task,groups in answer.items():
        packed[task]={k:report(task,y,z,rules["majority"][task])for k,(y,z)in groups.items()}
    return packed


def checked(k,rev,fit_digest):
    r=load(path(k))
    if r["signature"]!=signature(k,rev)or r["id"]!=k or r["fit"]!=fit_digest:
        raise ValueError("stale court geometry results")
    return r


def evaluate(data,code,cal):
    sha=file_hash(FILE)
    keys=set(q["key"]for q in cal["signature"]["fit"])
    result=Counter()
    for label,frozen in (("early",True),("late",False)):
        selected=[(k,t)for k,t in data.items()if (k in keys)==frozen]
        if not all((doc["year"]==g.TEST)!=frozen for k,(doc,b)in selected):
            raise ValueError("season included in own held-out result")
        test,calls,probes=g.inputs([value for k,value in selected])
        for (k,(metadata,extra)),table in zip(selected,test,strict=True):
            payload=project(table,cal)
            c=metadata["counts"]
            expanded=extra["counts"]if extra else {}
            labels=dict(provider=c.get("tag",0),service=expanded.get("chartServe",0),
                        target=expanded.get("targets",0),depth=expanded.get("returns",0),winner=c.get("winner",0))
            for name,target in labels.items():
                if payload[name]["all"]["n"]!=target:
                    raise ValueError("wrong reference length")
            content=dict(id=k,signature=signature(k,code),fit=sha,late=not frozen,
                edition=[metadata[q]for q in ("year","event","league")],scope=c,extra=expanded,
                flow={k:np.bincount(table[k],minlength=3).tolist()for k in ("app","landing","last")},
                tasks=payload)
            if path(k).exists():
                if content!=checked(k,code,sha):
                    raise ValueError("different decisions on replay")
            else:
                save(path(k),content)
            result.update({label+"-"+t:q["all"]["n"]for t,q in payload.items()})
        print(label,len(selected),calls,probes,flush=True)
    print(dict(result))


if __name__=="__main__":
    groups=sources()
    revision=version()
    trained=fit(groups,revision)
    print(trained["settings"],trained["majority"],flush=True)
    evaluate(groups,revision,trained)

