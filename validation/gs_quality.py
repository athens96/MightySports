"""Independent checks of duplicates, release differences and reference availability."""
from __future__ import annotations

from collections import Counter
import math

import numpy as np

from common import HERE, OUT, RAW, guard, load, save
import gs_match as match
import gs_overlap as cross
import gs_reference as ref
import gs_source as src

TAG="gamestate-reference-check"


def version():
    return guard(TAG,[HERE/p for p in ("gs_quality.py","gs_match.py","gs_overlap.py","gs_reference.py","gs_source.py",
                                      "GAMESTATE.md","GAMESTATE_SCORE.md")])


def defect(sample,pack):
    key=sample["clip"]
    folder=sample["split"]+"/"+key.replace("SNGS","SNMOT")
    _,info,boxes=cross.original(pack,folder)
    index={(i+1,a["id"]):a["box"] for i,row in enumerate(sample["rows"]) for a in row["objects"]}
    broken=[]
    for i,j in sorted(set(boxes)|set(index)):
        orig=boxes.get((i,j))
        new=index.get((i,j))
        if orig!=new:
            broken.append(dict(frame=i,track=j,role=info[j][0],width=None if orig is None else orig[2],
                               height=None if orig is None else orig[3],after=new is not None))
    return broken


def population(sample):
    counts=Counter(sample["counts"])
    observed=set()
    known=set()
    differences=[]
    for row in sample["rows"]:
        people=[p for p in row["objects"] if p["role"] in match.PLAYERS]
        counts["native"]+=1
        counts["allBoxes"]+=len(row["objects"])
        counts["insideNoCamera"]+=sum(not row["camera"] and ref.on_pitch(p["point"])for p in people)
        counts["playersWithCamera"]+=len(people)*row["camera"]
        counts["playersNoPoint"]+=sum(p["point"] is None for p in people)
        counts["keepersWithNumber"]+=sum(p["role"]=="goalkeeper" and p["jersey"] is not None for p in people)
        labels=Counter()
        for p in people:
            observed.add(p["id"])
            if p["jersey"] is not None:
                known.add(p["id"])
                labels[p["side"],str(p["jersey"])]+=1
            if row["camera"] and ref.on_pitch(p["point"]) and p["raw"] is not None:
                differences.append(math.dist(p["point"],p["raw"]))
        counts["ambiguousTeamNumber"]+=any(n>1 for n in labels.values())
    if (len(known)!=counts["jerseyTracks"] or len(observed)!=counts["athleteTracks"]
        or counts["native"]!=counts["ballSingle"]+counts["ballMultiple"]+counts["ballNone"]
        or counts["player"]+counts["goalkeeper"]!=counts["athletes"]
        or counts["map"]+counts["playersNoPoint"]!=counts["athletes"]
        or counts["cameraInside"]+counts["insideNoCamera"]!=counts["inside"]):
        raise ValueError("reference rows do not reconcile")
    counts.update(rawPaired=len(differences),rawFar=sum(v>2 for v in differences))
    return dict(counts),np.round(differences,7).tolist()


def main():
    rev=version()
    refs=ref.version()
    doc=load(OUT/(cross.TAG+".json"))
    data={}
    issues=[]
    for split in src.SPLITS:
        pack=cross.ZipFile(RAW/"broadcastmot"/(split+".zip")) if split in cross.COVERED else None
        try:
            for key in cross.targets(split):
                sample=ref.read(key,split,refs)
                link=doc["pairs"].get(key)
                if link is not None:
                    agree=link["sameSide"]
                    differ=link["pairedAthletes"]-agree
                    link.update(sideFlipped=int(agree<differ),sideResidual=min(agree,differ))
                    if (link["sameBoxes"]!=link["motBoxes"] or link["sameBoxes"]!=link["gsBoxes"]):
                        issues.extend(dict(clip=key,**row) for row in defect(sample,pack))
                elif pack:
                    raise ValueError("missing release comparison")
                counts,deltas=population(sample)
                if link and counts["allBoxes"]!=link["gsBoxes"]:
                    raise ValueError("inconsistent label count")
                h=sample["meta"]
                data[key]=dict(split=split,game=h["game_id"],half=h["game_time_start"].split()[0],
                               action=h["action_class"],counts=counts,correspondence=link,
                               deltas=deltas,repeat=doc["all"]["repeats"].get(key,0))
                print(split,key,counts["athletes"],counts["cameraInside"],len(deltas),flush=True)
        finally:
            if pack:
                pack.close()
    totals=Counter()
    for item in data.values():
        totals.update(item["counts"])
    if sum(src.SPLITS.values())!=len(data) or totals["native"]!=doc["all"]["frames"]:
        raise ValueError("missing data")
    if version()!=rev or ref.version()!=refs:
        raise RuntimeError("changed source")
    save(OUT/(TAG+".json"),dict(rev=rev,totals=dict(totals),clips=data,duplicates=doc["all"],differ=issues))
    print(dict(totals),issues,flush=True)


if __name__=="__main__":
    main()

