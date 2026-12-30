"""Compare sampled player tracks to SportsMOT ID boxes without team or ball labels."""
from __future__ import annotations

import argparse
import collections
import io
import tarfile

import numpy as np

from common import CACHE,OUT,load,rates,save
from mot import FILE,TAG,members,data,samples,length
from tools.court_audit import audit


def ground_truth(archive,seq,n):
    raw=data(archive,f"val/{seq}/gt/gt.txt",8*1024*1024)
    table=np.loadtxt(io.BytesIO(raw),delimiter=",",dtype=int)
    if (table.shape[1]!=9 or (table[:,6:]!=1).any() or (table[:,2:4]<0).any() or
            (table[:,4:6]<1).any() or set(table[:,0])!=set(range(1,n+1))):
        raise ValueError(f"invalid ground truth {seq}")
    tracks=sorted(set(table[:,1]))
    mapping={k:i for i,k in enumerate(tracks)}
    # Reuse the product audit's player + IDF1 logic. Fill absent tracks and
    # optional ball with NaN. Discard dummy team and ball metrics completely.
    count=len(tracks)+len(tracks)%2
    gt=np.full((n+1,count+1,4),np.nan)
    for i,who,x,y,w,h,*_ in table:
        if np.isfinite(gt[i,mapping[who],0]):
            raise ValueError("multiple observations of the same ID")
        gt[i,mapping[who]]=[x,y,w,h]
    return gt,count,len(tracks),len(table)


def observations(frame,court):
    if court:
        return dict(frame,ball=None)
    players=[]
    for player in frame["p"]:
        if player[2]=="ref":
            continue
        a,b,c,d=player[3:7]
        players.append(dict(id=f"{frame['scene']}-{player[0]}",side="?",u=(a+c)/2560,v=d/720,w=(c-a)/1280,h=(d-b)/720))
    return dict(t=frame["t"],scene=frame["scene"],status=frame["state"],players=players,ball=None)


def score(doc,archive):
    seq=doc["seq"]
    sport=doc["sport"]
    court=sport=="basketball"
    n=length(archive,seq)
    gt,count,ids,total=ground_truth(archive,seq,n)
    output=[]
    truth={}
    for (i,t),(idx,f) in zip(samples(n,court),doc["frames"],strict=True):
        if idx!=i or abs(t-f["t"])>.0001:
            raise ValueError("misaligned ID or time")
        frame=observations(f,court)
        if len(set(p["id"] for p in frame["players"]))!=len(frame["players"]):
            raise ValueError((seq,i,"duplicate predicted ID"))
        output.append(frame)
        truth[round(f["t"]*25)]=gt[i]
    result=audit(output,truth,1280,720,25,count)
    if len(output)!=result["samples"] or len(truth)!=len(output):
        raise ValueError("incorrect sample count")
    p=result["player"]
    player=rates(p["hit"],p["detected"],p["truth"])
    identity=rates(result["identity"]["matched"],player["pred"],player["ref"])
    return dict(key=seq,source=seq.rsplit("_c",1)[0],sport=sport,width=1280,height=720,n=n,fps=25,tracks=ids,
                total=total,samples=result["samples"],status=result["status"],player=player,id=identity,
                identity=result["identity"],scenes=len(set(f["scene"]for f in output)))


def main(partial=False):
    with tarfile.open(FILE,"r:")as archive:
        for sport,seqs in members().items():
            group=f"{TAG}-{sport}"
            for seq in seqs:
                name=CACHE/group/(seq+".json")
                if partial and not name.is_file():
                    continue
                doc=load(name)
                if doc["sport"]!=sport or doc["seq"]!=seq:
                    raise ValueError("wrong split")
                result=score(doc,archive)
                save(OUT/group/(seq+".json"),result)
                print(seq,result["samples"],result["player"]["recall"],result["id"]["f1"],result["status"],flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--partial",action="store_true")
    main(parser.parse_args().partial)

