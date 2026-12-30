"""Rotate three sectors with no shared team ID. Never consume evaluation labels in inference."""
from __future__ import annotations

import time
import numpy as np
import cv2

from common import HERE, CACHE, load, save, file_hash, guard
import moment_source as src
from moment_source import FORMS, SECTORS, ROLES, require

TAG = "moment-transfer-v2"
BUDGET = 200
TREES = 96
SEED = 352104


def version():
    return guard(TAG,[HERE/k for k in ("moment_model.py","moment_source.py","MOMENTS.md")])


def split(held):
    i = SECTORS.index(held)
    fit, tune = SECTORS[i-1], SECTORS[(i+1)%3]
    groups = {}
    for mode,g in (("test",held),("fit",fit),("tune",tune)):
        groups[mode] = [k for k,r in src.inventory().items() if r["sector"]==g]
    teams = {mode:{t for k in values for t in src.inventory()[k]["teams"]} for mode,values in groups.items()}
    require(sum(map(len,teams.values())) == len(set.union(*teams.values())) == 156, "same team")
    require(len(set.union(*map(set,groups.values()))) == sum(map(len,groups.values())) == 425,
            "test overlap")
    return dict(held=held, trained=fit, calibrated=tune, **groups)


def fit_data(group,side,base):
    batches, classes, used = [], [], {}
    for k in group["fit"]:
        d, grid = src.read(k,base,True)
        x = grid[:,side]
        y = np.array([FORMS.index(r["truth"][side]) for r in d["rows"]], dtype=np.int32)
        keep = np.flatnonzero(x[:,0]>0)
        if len(keep) > BUDGET:
            rng = np.random.default_rng([SEED,int(k),side])
            keep = np.sort(rng.choice(keep, BUDGET, replace=False))
        batches.append(x[keep])
        classes.append(y[keep])
        used[k] = len(keep)
    return np.concatenate(batches), np.concatenate(classes), used


def train(group,side,base):
    data, y, used = fit_data(group,side,base)
    require(len(data) == len(y) and len(data) >= 15000 and np.isfinite(data).all(), "training sample")
    cv2.setNumThreads(1)
    cv2.setRNGSeed(SEED+SECTORS.index(group["held"])*10+side)
    model = cv2.ml.RTrees_create()
    model.setMaxDepth(14)
    model.setMinSampleCount(12)
    model.setActiveVarCount(0)
    model.setCalculateVarImportance(False)
    model.setTermCriteria((cv2.TERM_CRITERIA_MAX_ITER,TREES,0.))
    require(model.train(data, cv2.ml.ROW_SAMPLE, y), "tree fit")
    return model, dict(used=used, counts=np.bincount(y,minlength=len(FORMS)).tolist())


def votes(model,x):
    eligible = x[:,0] > 0
    if not eligible.any():
        return np.zeros((len(x),len(FORMS)),dtype="u1")
    raw = model.getVotes(x[eligible], 0)
    classes = raw[0]
    require(len(set(classes.tolist()))==len(classes) and classes.min()>=0 and classes.max()<len(FORMS)
            and raw.shape[0]==1+eligible.sum(), "model response")
    result = np.zeros((len(x),len(FORMS)),dtype="u1")
    require(np.all(raw[1:]>=0) and np.all(raw[1:].sum(axis=1)==TREES), "incomplete votes")
    result[np.ix_(np.flatnonzero(eligible), classes)] = raw[1:]
    return result


def directory(group):
    return CACHE/TAG/group["held"]


def header(group):
    return directory(group)/"fold.json"


def record(group,k):
    return directory(group)/(k+".npz")


def manifest(group,base,code):
    doc = load(header(group))
    require(doc["source"]==base and doc["model"]==code and doc["split"]==group
            and doc["library"]==cv2.__version__, "saved model fold")
    require(set(doc["votes"]) == set(group["tune"]+group["test"]), "different predictions")
    for train in doc["fit"]:
        require(set(train["used"])==set(group["fit"]) and max(train["used"].values())<=BUDGET and
                sum(train["counts"])==sum(train["used"].values()), "training leak")
    return doc


def read(group,meta,key,raw):
    p = record(group,key)
    require(key not in group["fit"] and meta["votes"][key]==file_hash(p), "unseen team")
    with np.load(p,allow_pickle=False) as stored:
        out=stored["votes"]
    require(out.shape==(len(raw["rows"]),2,len(FORMS)), "different pass population")
    players = np.array([q["counts"] for q in raw["rows"]], dtype=int).reshape((-1,2))
    require(np.array_equal(out.sum(axis=2), ((players>=5)&(players<=10))*TREES), "unsupported snapshot")
    return out


def run():
    start = time.monotonic()
    base,code = src.version(),version()
    for aim in SECTORS:
        group = split(aim)
        if not header(group).exists():
            directory(group).mkdir(parents=True,exist_ok=True)
            models,fit = [],[]
            for side in range(2):
                forest,info = train(group,side,base)
                models.append(forest)
                fit.append(info)
                print(aim,ROLES[side],sum(info["counts"]),round(time.monotonic()-start,2),flush=True)
            inventory = {}
            for k in group["tune"]+group["test"]:
                _,grid = src.read(k,base,True)
                decision = np.stack([votes(m,grid[:,side]) for side,m in enumerate(models)],axis=1)
                path = record(group,k)
                tmp = path.with_suffix(".partial.npz")
                np.savez_compressed(tmp,votes=decision)
                tmp.replace(path)
                inventory[k] = file_hash(path)
            save(header(group),dict(source=base,model=code,library=cv2.__version__,split=group,fit=fit,votes=inventory))
        summary = manifest(group,base,code)
        print(aim,len(summary["votes"]),round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":
    run()

