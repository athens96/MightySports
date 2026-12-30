"""Use the same labels, rows, and random seed. Intervene only in history length and calibration."""
from __future__ import annotations

import argparse
from functools import lru_cache
from time import monotonic

import cv2
import numpy as np

from common import OUT, CACHE, HERE, load, save, file_hash, guard
import attack_features as f
import attack_models as m
import attack_alerts as a
import cold_features as cold
import transfer_echo as ext
import transfer_training as external
import transfer_signals as alarms

TAG="history-model"
ARM="filled"
KIND="counter"
POLICY="balanced"
EXTERNAL="foreign"
CONDITIONS={
    "normal":("original","original",False),
    "boundary":("original","original",True),
    "clipped":("short","original",True),
    "tuned":("short","tuned",True),
    "mixed":("new","mixed",True),
    "running":("continuous","mixed",False),
}
SELECTED=("clipped","tuned","mixed")


def version():
    return guard(TAG,[HERE/f for f in ("COLD_START.md","COLD_ALARMS.md","cold_features.py","cold_model.py",
        "transfer_training.py","transfer_echo.py","transfer_signals.py","attack_features.py","attack_models.py",
        "attack_alerts.py","phase_overlap.py")])


def design():
    return {**{str(i):p for i,p in enumerate(m.folds(),1)},EXTERNAL:external.split()}


def path(label):
    return OUT/TAG/(label+".json")


def votes_path(label):
    return CACHE/TAG/(label+".npz")


def signature(label,fold,rev):
    train=fold["fit"]+fold["tune"]
    callers=fold["test"]
    extra=[]
    if label==EXTERNAL:
        extra=[external.PATH]+[f(k) for k in ext.clips.GROUPS for f in (ext.record,alarms.target)]
    else:
        extra=[m.record(ARM,KIND,fold),a.target(ARM,KIND,fold)]
    return dict(label=label,rev=rev,opencv=cv2.__version__,fold=fold,
            inputs={k:file_hash(cold.record(k))for k in train+callers},
            labels={k:file_hash(m.phase.SKILL/f"{k}_phases_of_play.csv")for k in train},
            control=[file_hash(p)for p in extra])


@lru_cache(maxsize=20)
def partial(key,rev):
    cold.checked(key,rev)
    with np.load(cold.target(key),allow_pickle=False)as p:
        return {k:p[k]for k in p.files}


def sample_pairs(fold,base,replay):
    original,y,header,counts=m.samples(ARM,KIND,fold,base)
    mixed=original.copy()
    first=total=0
    replaced={}
    for key in fold["fit"]:
        g,fields=m.geometry(key,"all",base)
        c=partial(key,replay)
        if fields!=header:
            raise ValueError("different training features")
        values=m.tag_training(key,KIND,g["tick"],g["scene"],fold).ravel()
        ok=np.tile(g["ready"],2)
        pos=np.flatnonzero((values==1)&ok)
        neg=np.flatnonzero((values==0)&ok)
        rng=np.random.default_rng([m.SEED,int(key),m.KINDS.index(KIND)])
        neg=rng.choice(neg,min(len(neg),m.NEGATIVES),replace=False)
        take=np.sort(np.r_[pos,neg])
        last=first+len(take)
        if (not np.array_equal(y[first:last],values[take])or
                not np.array_equal(original[first:last],g["x"].reshape(-1,original.shape[1])[take])):
            raise ValueError("different training examples")
        replace=np.tile(c["replace"],2)[take]
        if np.any(replace&(~np.tile(c["ready"],2)[take] | (np.tile(c["age"],2)[take]>=cold.WINDOW))):
            raise ValueError("wrong history mask")
        mixed[first+np.flatnonzero(replace)]=c["x"].reshape(-1,original.shape[1])[take[replace]]
        replaced[key]=[len(take),int(replace.sum()),int(values[take[replace]].sum())]
        total+=int(replace.sum())
        first=last
    if first!=len(y)or not 0<total<first:
        raise ValueError("wrong history sample count")
    return original,mixed,y,counts,replaced


def fit(x,y,seed):
    trees=m.configure(seed)
    if not trees.train(x,cv2.ml.ROW_SAMPLE,y):
        raise ValueError("fit")
    return external.Model(trees,dict(columns=x.shape[1]))


def calibrate(key,group,votes,fold):
    if key not in fold["tune"]or key in fold["test"]or key in fold["fit"]:
        raise ValueError("calibration must be separate")
    clock,scene=a.stamps(key)
    a.validate(clock,scene,votes)
    refs,index=a.truth(key,KIND)
    if len(group)!=len(clock) or np.any((np.diff(scene)!=0)&(np.diff(group)==0)):
        raise ValueError("sample crosses the half")
    output=[]
    for threshold in range(1,m.TREES+1):
        pos,side=a.alerts(clock,group,votes,threshold)
        hit=index[side,pos]
        output.append([len(np.unique(hit[hit>=0])),len(pos),len(refs)])
    return np.array(output,dtype="i8")


def prove_external(model1,model2,cuts,arrays):
    probes=0
    for key in ext.clips.GROUPS:
        ext.checked(key,ext.version())
        normal=alarms.checked(key,alarms.version())
        with np.load(ext.target(key),allow_pickle=False)as d:
            for setting in ext.ASSIGNMENTS:
                for name,model in (("short",model1),("new",model2)):
                    votes,recheck=model.run(d[setting],d["ready"],833)
                    probes+=recheck
                    a.validate(d["tick"],d["scene"],votes)
                    if name=="short":
                        prior=normal["signals"][setting][ARM][KIND]
                        pos,who=a.alerts(d["tick"],d["scene"],votes,cuts["original"])
                        original,_=alarms.verify(pos,who,d["scene"],d["tick"],d["clock"],f.SIDES,votes,cuts["original"])
                        if original!=prior["events"] or cuts["original"]!=prior["cut"]:
                            raise ValueError("external baseline cannot be reproduced")
                    arrays[key+"_"+setting+"_"+name]=votes
    return probes


def train(label,fold,rev,base,replay):
    sig=signature(label,fold,rev)
    original,masked,y,counts,replaced=sample_pairs(fold,base,replay)
    if label==EXTERNAL:
        report=external.read()["models"][ARM][KIND]
        seed=report["seed"]
        curve=report["sweep"]
        threshold=report["cut"]
        baseline=report["counts"]
    else:
        prev=m.read(ARM,KIND,fold,m.version())
        app=a.checked(ARM,KIND,fold,a.version())
        seed=prev["fit"]["seed"]
        curve=app["grid"]
        threshold=app["cuts"][POLICY]
        baseline=prev["fit"]["counts"]
    if counts!=baseline:
        raise ValueError("different training counts")
    model=fit(original,y,seed)
    amended=fit(masked,y,seed)
    del original,masked,y
    allvotes={}
    grids={k:np.zeros((m.TREES,3),dtype="i8")for k in ("original","tuned","mixed")}
    probes=compared=tiny=0
    for key in fold["tune"]+fold["test"]:
        g,_=m.geometry(key,"all",base)
        c=partial(key,replay)
        control,check=model.run(g["x"],g["ready"],1081)
        probes+=check
        if label!=EXTERNAL:
            with np.load(m.target(ARM,KIND,fold),allow_pickle=False)as known:
                if not np.array_equal(known["game"+key],control):
                    raise ValueError("full match predictions not reproducible")
                compared+=int(control.size)
        a.validate(g["tick"],g["scene"],control)
        short,test=model.run(c["x"],c["ready"],1081)
        mixed,other=amended.run(c["x"],c["ready"],1081)
        probes+=test+other
        same=c["age"]>=cold.WINDOW
        tiny+=int(np.count_nonzero(control[:,same]!=short[:,same]))
        if key in fold["tune"]:
            grids["original"]+=calibrate(key,g["scene"],control,fold)
            grids["tuned"]+=calibrate(key,c["group"],short,fold)
            grids["mixed"]+=calibrate(key,c["group"],mixed,fold)
        else:
            live,last=amended.run(g["x"],g["ready"],1081)
            probes+=last
            for code,matrix in (("original",control),("short",short),("new",mixed),("continuous",live)):
                allvotes[key+"_"+code]=matrix
    if grids["original"].tolist()!=curve:
        raise ValueError("control calibration changed")
    cuts={name:a.select(values,POLICY)for name,values in grids.items()}
    if threshold!=cuts["original"]:
        raise ValueError("control threshold changed")
    if label==EXTERNAL:
        probes+=prove_external(model,amended,cuts,allvotes)
    dest=votes_path(label)
    dest.parent.mkdir(exist_ok=True,parents=True)
    tmp=dest.with_suffix(".temp")
    with tmp.open("wb")as stream:
        np.savez(stream,**allvotes)
    if sig!=signature(label,fold,rev):
        raise ValueError("replay changed while fitting")
    tmp.replace(dest)
    save(path(label),dict(signature=sig,seed=seed,probes=probes,compared=compared,afterEight=tiny,
         changed=replaced,counts=counts,thresholds=cuts,curves={n:c.tolist()for n,c in grids.items()},digest=file_hash(dest)))


def checked(label,fold,rev):
    q=load(path(label))
    if (q["signature"]!=signature(label,fold,rev)or file_hash(votes_path(label))!=q["digest"]
            or q["thresholds"]!={name:a.select(v,POLICY)for name,v in q["curves"].items()}):
        raise ValueError("changed history classifier")
    return q


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("labels",nargs="*")
    args=ap.parse_args()
    start=monotonic()
    rev,base,replay=version(),f.version(),cold.version()
    groups=design()
    for label in args.labels or [EXTERNAL,*(str(i)for i in range(1,19))]:
        fold=groups[label]
        if not path(label).exists():
            train(label,fold,rev,base,replay)
        r=checked(label,fold,rev)
        print(label,r["thresholds"],r["afterEight"],round(monotonic()-start,1),flush=True)


if __name__=="__main__":
    main()

