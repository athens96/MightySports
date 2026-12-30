"""Fit only on the A-League, seal all six alert thresholds before touching further inputs."""
from __future__ import annotations

import argparse
from dataclasses import dataclass
from time import monotonic

import cv2
import numpy as np

from common import HERE, OUT, load, save, guard, file_hash
import attack_features as f
import attack_models as m
import attack_alerts as a

TAG="transfer-training"
SEED=2607316
TUNE=("1886347","1996436","2007721")
RULE="balanced"
MAIN="filled"
PATH=OUT/TAG/"thresholds.json"


def version():
    return guard(TAG,[HERE/k for k in ("TRANSFER.md","transfer_training.py","ATTACK_LAB.md",
                    "attack_features.py","attack_models.py","attack_alerts.py","phase_overlap.py","feeds.py")])


def split():
    keys=sorted(f.keys())
    draw=sorted(np.random.default_rng(SEED).choice(keys,3,replace=False).tolist())
    if draw!=list(TUNE)or len(keys)!=20 or len(set(keys))!=len(keys):
        raise ValueError("declared calibration selection changed")
    return dict(fit=sorted(set(keys)-set(TUNE)),tune=list(TUNE),test=[],teams=[],skip=[])


def signature():
    g=split()
    return dict(version=version(),opencv=cv2.__version__,seed=SEED,training=g["fit"],calibration=g["tune"],
            labels={k:file_hash(m.phase.SKILL/(k+"_phases_of_play.csv"))for k in f.keys()},
            features={v:{k:file_hash(f.result(k,v))for k in f.keys()}for v in f.VIEWS})


@dataclass
class Model:
    estimator: object
    report: dict

    def run(self,matrix,ready,step):
        if matrix.ndim!=3 or matrix.shape[:2]!=(2,len(ready)) or not np.isfinite(matrix).all():
            raise ValueError("invalid external feature array")
        cols=self.report["columns"]
        ix=np.flatnonzero(ready)
        counts=np.full((2,len(ready)),-1,dtype="i1")
        if not len(ix):
            return counts,0
        probes=ix[::step]
        for j,side in enumerate(matrix):
            x=side[:,:cols]
            counts[j,ix]=m.decide(self.estimator,x[ix])
            for i in probes:
                if m.decide(self.estimator,x[i:i+1])[0]!=counts[j,i]:
                    raise ValueError("batch vote differs from individual vote")
        return counts,len(probes)*2


def train(arm,kind,fold,base):
    first,targets,header,counts=m.samples(arm,kind,fold,base)
    seed=m.SEED+SEED+m.KINDS.index(kind)
    model=m.configure(seed)
    if not model.train(first,cv2.ml.ROW_SAMPLE,targets):
        raise ValueError("training failed")
    info=dict(arm=arm,kind=kind,seed=seed,counts=counts,columns=first.shape[1],header=header)
    del first,targets
    detector=Model(model,info)
    curve=np.zeros((m.TREES,3),dtype="i8")
    probes=0
    for key in fold["tune"]:
        q,h=m.geometry(key,m.view(arm),base)
        if key in counts or h!=header:
            raise ValueError("leak into calibration")
        p,k=detector.run(q["x"],q["ready"],751)
        probes+=k
        curve+=a.sweep(key,kind,p,fold["tune"])
    chosen=a.select(curve,RULE)
    info.update(sweep=curve.tolist(),cut=chosen,calibration=curve[chosen-1].tolist(),checks=probes)
    return detector


def build():
    begin=monotonic()
    sig=signature()
    fold=split()
    base=f.version()
    family={}
    expected=load(PATH)if PATH.is_file()else None
    if expected is not None and expected["signature"]!=sig:
        raise ValueError("unexpected training inputs")
    for arm in f.ARMS:
        family[arm]={}
        for kind in m.KINDS:
            branch=train(arm,kind,fold,base)
            if expected is not None and expected["models"][arm][kind]!=branch.report:
                raise ValueError("classifier did not reproduce calibration")
            family[arm][kind]=branch
            print("fit",arm,kind,branch.report["cut"],branch.report["calibration"],round(monotonic()-begin,1),flush=True)
        m.geometry.cache_clear()
    result=dict(signature=sig,models={k:{t:r.report for t,r in x.items()}for k,x in family.items()})
    if sig!=signature() or (expected is not None and expected!=result):
        raise ValueError("unexpected training revision")
    if expected is None:
        save(PATH,result)
    read()
    return family


def read():
    doc=load(PATH)
    if doc["signature"]!=signature()or set(doc["models"])!=set(f.ARMS):
        raise ValueError("invalid training signature")
    same=None
    for arm,branches in doc["models"].items():
        if set(branches)!=set(m.KINDS):
            raise ValueError("task set changed")
        for kind,r in branches.items():
            if (set(r["counts"])!=set(doc["signature"]["training"])or len(r["sweep"])!=64
                    or r["arm"]!=arm or r["kind"]!=kind or r["cut"]!=a.select(r["sweep"],RULE)
                    or r["calibration"]!=r["sweep"][r["cut"]-1]):
                raise ValueError("bad fitted threshold")
            if same is not None and same!=r["header"]:
                raise ValueError("column disagreement")
            same=r["header"]
    return doc


if __name__=="__main__":
    opts=argparse.ArgumentParser()
    opts.add_argument("--repeat",action="store_true")
    args=opts.parse_args()
    if not PATH.is_file()or args.repeat:
        build()
    read()

