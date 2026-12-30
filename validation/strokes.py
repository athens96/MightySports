"""Low-resolution tennis stress test from nine OSL test matches.

One full-court preset per match comes from the first point. No annotated event
time or class is passed to the analyser. The fixed, balanced sample does not
measure the prevalence of swings, entire rallies or automatic serve recognition.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import tarfile
import tempfile
import time
from pathlib import Path

import cv2 as cv
import duckdb

from common import CACHE,HERE,OUT,RAW,SOCCER,STUDIO,guard,load,save
from courts.geometry import Settings
from courts.session import Networks,analyse_clip
from football.pose import available
from nba import court_session

BASE=RAW/"oslCl"
TAG="tennis-strokes"
# (first frame used, near left, far left, far right, near right). The near
# baseline maps to x=0. Calibration points are excluded by original rally.
LINES=[
    (1,(36,114),(82,31),(170,31),(217,115)),
    (1311,(45,108),(85,31),(165,31),(205,108)),
    (3248,(43,112),(84,31),(169,31),(212,112)),
    (3703,(53,113),(95,31),(181,32),(224,116)),
    (4082,(24,124),(79,35),(178,35),(237,124)),
    (6112,(6,126),(61,35),(170,35),(220,126)),
    (6511,(22,130),(76,38),(186,38),(246,131)),
    (8563,(24,128),(69,42),(179,42),(226,128)),
    (9494,(24,129),(73,38),(182,38),(241,130))
]


def chosen():
    db=duckdb.connect(config={"threads":1})
    try:
        db.from_parquet(str(BASE/"test/metadata.parquet")).create_view("m")
        db.from_parquet(str(BASE/"test/shard_manifest.parquet")).create_view("s")
        joined=db.sql("""
           select sample_index, sample_payload, relative_path, wds_member
           from m join s using(sample_id) where s.status='ok' order by sample_index
        """).fetchall()
    finally:
        db.close()
    checks={}
    for row in (BASE/"checksums.sha256").read_text().splitlines():
        digest,path=row.split(None,1)
        checks[path]=digest
    samples=[]
    for i,payload,path,member in joined:
        info=json.loads(payload)
        meta=info["metadata"]
        c=meta["conversion"]
        if (i!=len(samples)or member!=f"{i:09d}.0.mp4" or path!=info["inputs"][0]["path"]
                or (c["width"],c["height"])!=(256,144) or meta["source_split"]!="test"):
            raise ValueError("unexpected stroke data")
        samples.append(dict(index=i,id=info["id"],digest=checks[path],member=member,game=meta["game_id"],
                rally=meta["source_record_id"],label=info["labels"]["action"]["label"],
                t=c["event_offset_ms"]/1000,fps=info["inputs"][0]["fps"],n=c["frame_count"]))
    groups=collections.defaultdict(list)
    matches=sorted({q["game"]for q in samples})
    if len(samples)!=9858 or len(matches)!=9:
        raise ValueError("incomplete tennis split")
    calibration={samples[i]["rally"]for i,*_ in LINES}
    calibration.add(samples[3]["rally"])
    for q in samples:
        k=matches.index(q["game"])
        if samples[LINES[k][0]]["game"]!=q["game"]:
            raise ValueError("preset mismatch")
        if q["rally"] not in calibration:
            groups[k,q["label"]].append(dict(q,preset=k))
    result=[]
    for k in sorted(groups):
        ranked=sorted(groups[k],key=lambda q:hashlib.sha256(("audit-2026/"+q["id"]).encode()).digest())
        result.extend(ranked[:12])
    if len(result)!=432 or len({q["digest"] for q in result})!=432:
        raise ValueError("sampling failed")
    return sorted(result,key=lambda q:q["index"])


def analyse(content,preset,nets,history):
    cfg=Settings.from_dict(dict(sport="tennis",mode="auto",match="singles",camera="follow",fps=60,
                    view="full",anchors=[[x/256,y/144]for x,y in LINES[preset][1:]]))
    with tempfile.NamedTemporaryFile(dir=CACHE,suffix=".mp4")as tmp:
        tmp.write(content)
        tmp.flush()
        result=analyse_clip(Path(tmp.name),cfg,nets=nets)
    result["name"]="clip"
    extracted=history(result)
    frames=result["frames"]
    positions={f["t"]:{p["id"]:p.get("x")for p in f["players"]}for f in frames}
    called=[]
    for e in extracted["actions"]:
        if e["kind"] not in ("stroke","serve"):
            continue
        x=positions[e["t"]][e["id"]]
        called.append(dict(t=e["t"],kind=e["kind"],side="near"if x<11.885 else "far",known=e["known"]))
    return dict(frames=len(frames),fps=result["fps"],states=dict(collections.Counter(f["status"]for f in frames)),
         residual=max(abs(f["t"]*result["fps"]-i)for i,f in enumerate(frames)),
         players=sum(bool(f["players"])for f in frames),contacts=sum(bool(f["contact"])for f in frames),
         balls=sum(bool(f["ball"])for f in frames),actions=called)


def run(sample):
    cv.setNumThreads(1)
    files=[Path(__file__),HERE/"court_runner.mjs",*(STUDIO/"courts").glob("*.py"),STUDIO/"models/tennis-ball.onnx",
           SOCCER/"src/football/pose.py",*available().values(),*(STUDIO/"web").glob("court-*.mjs")]
    revision=guard(TAG,files)
    net=Networks()
    start=time.monotonic()
    with tarfile.open(BASE/"test/shards/shard-000000.tar","r:")as archive,court_session() as history:
        for j,q in enumerate(sample,1):
            dest=CACHE/TAG/(str(q["index"])+".json")
            if dest.is_file():
                doc=load(dest)
                if doc["revision"]!=revision or doc["digest"]!=q["digest"]:
                    raise ValueError("stale prediction")
            else:
                member=archive.getmember(q["member"])
                if not member.isfile() or not 0<member.size<1_000_000:
                    raise ValueError("member size/type")
                content=archive.extractfile(member).read()
                if hashlib.sha256(content).hexdigest()!=q["digest"]:
                    raise ValueError("bad content")
                result=analyse(content,q["preset"],net,history)
                doc=dict(revision=revision,digest=q["digest"],**result)
                save(dest,doc)
            if doc["residual"]>.15 or doc["frames"]!=q["n"] or abs(doc["fps"]-q["fps"])>.01:
                raise ValueError((q["index"],"clock or sample count"))
            if j%12==0 or j==len(sample):
                print("through",j,q["index"],round(time.monotonic()-start,1),flush=True)


def score(sample):
    out=[]
    for q in sample:
        pred=load(CACHE/TAG/(str(q["index"])+".json"))
        if pred["digest"]!=q["digest"]:
            raise ValueError("wrong video")
        actions=pred["actions"]
        near=[e for e in actions if abs(e["t"]-q["t"])<=.200001]
        consistent=[e for e in near if q["label"].startswith(e["side"]+"_")]
        row=dict(index=q["index"],game=q["game"],rally=q["rally"],label=q["label"],frames=pred["frames"],
                 play=pred["states"].get("play",0),players=pred["players"],balls=pred["balls"],
                 contacts=pred["contacts"],reported=len(actions),timed=bool(near),side=bool(consistent))
        out.append(row)
        save(OUT/TAG/(str(q["index"])+".json"),row)
    print("totals",{k:sum(q[k]for q in out)for k in ("frames","play","players","balls","contacts","reported","timed","side")})


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--limit",type=int)
    args=cli.parse_args()
    sample=chosen()[:args.limit]
    run(sample)
    score(sample)

