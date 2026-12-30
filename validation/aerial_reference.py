"""Reconcile TeamTrack and SoccerTrack, retaining the extra annotation tail as a diagnostic."""
from __future__ import annotations
import argparse
from collections import Counter
import csv
import numpy as np

from common import HERE,STUDIO,CACHE,RAW,OUT,file_hash,guard,load,save
from tools.court_audit import load_labels
from score_video import pts
import aerial_run as run

TAG="aerial-reference"


def label_path(meta):
    return run.INPUT/meta["camera"]/"annotations"/(meta["seq"]+".csv")


def unique_id(part,index):
    return (int(part)*11+int(index)) if part!="BALL" else 22


def label_info(p):
    with p.open(encoding="utf-8-sig",newline="")as stream:
        lines=csv.reader(stream)
        a,b,c,d=(next(lines)for _ in range(4))
        assert [a[0],b[0],c[0],d[0]]==["TeamID","PlayerID","Attributes","frame"]
        assert a[1:]==["0"]*44+["1"]*44+["BALL"]*4
        assert b[1:]==[str(v)for _ in range(2) for v in sorted(range(11),key=str) for j in range(4)]+["BALL"]*4
        assert c[1:]==["bb_height","bb_left","bb_top","bb_width"]*23
        numbers=[int(x[0]) for x in lines]
    assert numbers==list(range(1,len(numbers)+1))
    return [unique_id(t,n)for t,n in zip(a[1::4],b[1::4],strict=True)],len(numbers)


def as_matrix(p):
    order,n=label_info(p)
    raw=load_labels(p)
    assert list(raw)==list(range(n))
    matrix=np.stack(list(raw.values()))
    assert matrix.shape==(n,23,4)
    return matrix,order


def prepare(meta,db):
    c=meta["seq"]
    p=label_path(meta)
    n=meta["n"]
    times=pts(c,n,run.check_file(meta))
    err=float(np.abs(times/1e6-np.arange(n)/meta["fps"]).max())
    assert err<1e-5
    ref,order=as_matrix(p)
    if meta["split"]=="test":
        assert file_hash(p)==file_hash(RAW/"teamcsv"/(c+".csv"))
    rows=db.sql("select frame,track_id,x,y,w,h from boxes where sequence=? order by frame,track_id",params=[c]).fetchall()
    packed=np.asarray(rows,float)
    i,j=packed[:,0].astype(int),packed[:,1].astype(int)
    assert np.all((i>=0)&(i<len(ref))) and np.all((j>=0)&(j<23))
    assert np.all(np.diff(i*23+j)>0)
    target=ref[i,j]
    delta=np.abs(target-packed[:,2:])
    assert np.all(np.isfinite(delta)) and delta.max()<=1.000001
    assert db.sql("select end_frame from s where sequence=?",params=[c]).fetchone()[0]==len(ref)
    tail=len(ref)-n
    assert (tail==0 or (meta["camera"]=="top_view" and tail in (3,4,6)))
    valid=(np.isfinite(ref).all(axis=2)&(ref[:,:,:2]>=0).all(axis=2)&(ref[:,:,2:]>0).all(axis=2))
    match=np.zeros_like(valid)
    match[i,j]=True
    annotation=ref[:n]
    desc=dict(**meta,annotations=len(ref),frameError=err,held=tail,
              players=int(valid[:n,:22].sum()),balls=int(valid[:n,22].sum()),converted=len(target),
              retained=int((i<n).sum()),unconverted=int((valid&~match).sum()),extra=int((match&~valid).sum()),
              delta=float(delta.max()),index=order,annotationDigest=file_hash(p))
    f=CACHE/TAG/(c+".npz")
    f.parent.mkdir(parents=True,exist_ok=True)
    np.savez_compressed(f,boxes=annotation,times=times)
    save(OUT/TAG/(c+".json"),desc)
    return desc


def matrices(meta):
    with np.load(CACHE/TAG/(meta["seq"]+".npz"))as z:
        return z["boxes"],z["times"]


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--only",nargs="+")
    args=cli.parse_args()
    guard(TAG,[HERE/"aerial_reference.py",HERE/"SOCCERTRACK.md",HERE/"score_video.py",STUDIO/"tools/court_audit.py"])
    stats=Counter()
    with run.connection()as db:
        db.from_parquet(str(run.video.BASE/"annotations/boxes.parquet")).create_view("boxes")
        for meta in run.sources():
            if args.only and meta["seq"]not in args.only:
                continue
            print("checking",meta["seq"],flush=True)
            q=prepare(meta,db)
            stats.update({k:q[k]for k in ("n","annotations","players","balls","converted","retained","unconverted","extra","held")})
    print(dict(stats))
    if not args.only:
        assert stats["n"]==103500 and stats["held"]==23 and stats["converted"]==2378365


if __name__=="__main__":
    main()

