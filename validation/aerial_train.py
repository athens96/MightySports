"""Calibration-room experiment on colour cues, ablated with past-only motion features."""
from __future__ import annotations
from dataclasses import dataclass
from collections import Counter
import argparse
import time

import cv2 as cv
import numpy as np

from common import OUT,HERE,CACHE,STUDIO,guard,save,load,file_hash,rates
import aerial_frames as frames
import aerial_samples as features
import aerial_reference as ref
import cell_metrics as metrics
from tools.court_audit import _overlap

TAG="aerial-trained"
VARIANTS=("static","motion")
VIEWS=("top_view","wide_view")
RECALL_GRID=np.arange(2,39)/40
TREES=64


def covariates(data,method):
    if method=="static":
        return data["static"]
    if method=="motion":
        return np.hstack([data["static"],data["motion"]])
    raise ValueError(method)


def classes(data,truth):
    labels=[]
    offsets=[]
    ids=data["index"]
    for frame in np.unique(ids):
        p=data["boxes"][ids==frame]
        b=truth[frame,:22]
        valid=b[metrics.valid(b)]
        if not len(valid):
            labels.append(np.zeros(len(p),int))
            offsets.append(np.zeros_like(p))
            continue
        o=_overlap(p,valid)
        best=o.max(axis=1)
        labels.append(np.where(best>=.4,1,np.where(best<.2,0,-1)))
        q=valid[o.argmax(axis=1)]
        change=(q[:,:2]+q[:,2:]*.5-p[:,:2]-p[:,2:]*.5)/p[:,2:]
        size=np.log(q[:,2:]/p[:,2:])
        offsets.append(np.hstack([change,size]))
    return np.concatenate(labels).astype(np.int32),np.concatenate(offsets).astype(np.float32)


def examples(rows,version):
    design=[]
    truth=[]
    shift=[]
    for row in rows:
        if frames.group(row)!="learn":
            raise ValueError("training clips only")
        x=features.read(row,version)
        labels,offset=classes(x,ref.matrices(row)[0])
        design.append(x)
        truth.append(labels)
        shift.append(offset)
    return {k:np.vstack([x[k]for x in design])for k in VARIANTS},np.concatenate(truth),np.vstack(shift)


def tree(x,y,seed):
    cv.setRNGSeed(seed)
    model=cv.ml.RTrees_create()
    model.setMaxDepth(12)
    model.setMinSampleCount(6)
    model.setMaxCategories(2)
    model.setActiveVarCount(22)
    model.setTermCriteria((cv.TERM_CRITERIA_COUNT,TREES,0.))
    model.setCalculateVarImportance(False)
    model.setRegressionAccuracy(.005)
    if not model.train(np.ascontiguousarray(x),cv.ml.ROW_SAMPLE,np.ascontiguousarray(y)):
        raise ValueError("failed to fit forest")
    return model


@dataclass
class Model:
    classifier: object
    correction: list

    @classmethod
    def train(cls,x,labels,offset):
        subset=labels>=0
        positive=labels==1
        if positive.sum()<200 or (labels==0).sum()<200:
            raise ValueError("not enough training examples")
        classifier=tree(x[subset],labels[subset],254)
        assert classifier.isClassifier()
        correction=[tree(x[positive],offset[positive,k],255+k)for k in range(4)]
        assert not any(t.isClassifier()for t in correction)
        return cls(classifier,correction)

    def predict(self,data,method,meta):
        x=covariates(data,method)
        boxes=data["boxes"]
        scores=self.classifier.getVotes(x,0)
        assert scores.shape==(len(x)+1,2)and list(scores[0])==[0,1] and np.all(scores[1:].sum(1)==TREES)
        strength=scores[1:,1]/float(TREES)
        delta=np.column_stack([m.predict(x)[1].reshape(-1) for m in self.correction])
        center=boxes[:,:2]+(.5+delta[:,:2])*boxes[:,2:]
        size=boxes[:,2:]*np.exp(delta[:,2:])
        limits=np.array([meta["width"],meta["height"]])
        tl=np.clip(center-size/2,0,limits)
        br=np.clip(center+size/2,0,limits)
        refined=np.column_stack([tl,br-tl,strength])
        assert metrics.valid(refined[:,:4]).all()
        return refined

    def store(self,folder):
        folder.mkdir(exist_ok=True,parents=True)
        files={}
        for i,t in enumerate([self.classifier,*self.correction]):
            path=folder/f"{i}.xml"
            t.save(str(path))
            files[path.name]=file_hash(path)
        return files

    @classmethod
    def restore(cls,folder,files):
        models=[]
        for i in range(5):
            path=folder/f"{i}.xml"
            if file_hash(path)!=files[path.name]:
                raise ValueError("model mismatch")
            models.append(cv.ml.RTrees_load(str(path)))
        return cls(models[0],models[1:])


def restrict(items):
    # NMS in decreasing score order is independent of the eventual cutoff.
    if len(items)==0:
        return np.zeros((0,5),float)
    keep=cv.dnn.NMSBoxes(items[:,:4].tolist(),items[:,4].tolist(),0.,.35)
    return items[np.asarray(keep,int).reshape(-1)]


def by_clock(row,model,method,data):
    out=model.predict(data,method,row)
    t=data["index"]
    return {int(i):restrict(out[t==i]) for i in np.unique(t)}


def tune(rows,model,method,signature):
    scores=Counter()
    pred=Counter()
    n=0
    breaks=list(map(float,RECALL_GRID))
    for row in rows:
        if frames.group(row)!="tune":
            raise ValueError("tuning clips only")
        coords,_=ref.matrices(row)
        trial=by_clock(row,model,method,features.read(row,signature))
        for frame,proposals in trial.items():
            b=coords[frame,:22]
            n+=int(metrics.valid(b).sum())
            counts={}
            for threshold in breaks:
                cells=proposals[proposals[:,4]>=threshold]
                k=len(cells)
                if k not in counts:
                    counts[k]=len(metrics.spatial(cells,b)[0])
                pred[threshold]+=k
                scores[threshold]+=counts[k]
    best=max(breaks,key=lambda h:(2*scores[h]/(pred[h]+n),h))
    return dict(cutoff=best,**rates(scores[best],pred[best],n))


def folder(cam,method):
    return CACHE/TAG/cam/method


def train(camera,revision,sig):
    learn=[r for r in frames.source_list(("learn",))if r["camera"]==camera]
    tune_rows=[r for r in frames.source_list(("tune",))if r["camera"]==camera]
    assert len(learn)==6 and len(tune_rows)==3
    data,labels,offset=examples(learn,sig)
    doc=dict(version=revision,feature=sig,learn=[r["seq"]for r in learn],tune=[r["seq"]for r in tune_rows],
             positive=int((labels==1).sum()),negative=int((labels==0).sum()),held=int((labels<0).sum()),models={})
    for name in VARIANTS:
        x=covariates(data,name)
        t=time.monotonic()
        model=Model.train(x,labels,offset)
        q=tune(tune_rows,model,name,sig)
        location=folder(camera,name)
        files=model.store(location)
        restored=Model.restore(location,files)
        first=features.read(tune_rows[0],sig)
        assert np.array_equal(model.predict(first,name,tune_rows[0]),restored.predict(first,name,tune_rows[0]))
        doc["models"][name]=dict(metrics=q,files=files)
        print(camera,name,doc["positive"],q,round(time.monotonic()-t,2),flush=True)
    save(CACHE/TAG/(camera+".json"),doc)
    return doc


def evaluate(doc,cam,sig):
    assert doc["feature"]==sig
    methods={
        name:(Model.restore(folder(cam,name),doc["models"][name]["files"]),doc["models"][name]["metrics"]["cutoff"])
        for name in VARIANTS
    }
    for row in frames.source_list():
        if row["camera"]!=cam:
            continue
        key=row["seq"]
        if key in set(doc["tune"]+doc["learn"]) or frames.group(row)not in frames.SPLITS:
            raise ValueError("data overlap")
        data=features.read(row,sig)
        values={name:by_clock(row,learner,name,data)for name,(learner,score)in methods.items()}
        ids=list(values["static"])
        assert ids==list(values["motion"])
        predictions=[]
        for i in ids:
            q=dict(i=i,seeds=dict(people=data["boxes"][data["index"]==i].tolist(),balls=[]))
            for name,records in values.items():
                px=records[i]
                q[name]=dict(people=px[px[:,4]>=methods[name][1]].tolist(),balls=[])
            predictions.append(q)
        # Seal the predicted boxes before evaluation opens any held-out truth.
        save(CACHE/TAG/"predictions"/(key+".json"),dict(key=key,frames=predictions,version=doc["version"]))
        print("pred",key,len(predictions),flush=True)


def signature():
    return guard(TAG,[HERE/f for f in ("CAMERA_TRAIN.md","aerial_train.py","aerial_samples.py","aerial_peaks.py",
           "aerial_reference.py","cell_metrics.py","matchers.py","score_cells.py")]+[STUDIO/"tools/court_audit.py"])


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--part",nargs="+",choices=("train","evaluate"),default=["train","evaluate"])
    args=cli.parse_args()
    cv.setNumThreads(1)
    rev=signature()
    sig=features.version()
    for cam in VIEWS:
        if "train"in args.part:
            train(cam,rev,sig)
        if "evaluate"in args.part:
            doc=load(CACHE/TAG/(cam+".json"))
            assert doc["version"]==rev
            evaluate(doc,cam,sig)
    assert rev==signature()and sig==features.version()


if __name__=="__main__":
    main()

