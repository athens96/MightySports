"""Read the 107 extra SoccerTrack clips. No player, ball or calibration input."""
from __future__ import annotations
import argparse
from collections import Counter
import time

import cv2 as cv
import duckdb
from common import SOCCER,HERE,OUT,RAW,CACHE,file_hash,guard,load,save
import video
from football.analysis import run
from football.net import Vision

INPUT=RAW/"soccertrack"
PREVIOUS="video-test-soccer-standard"
TAG="aerial-video"


def connection():
    db=duckdb.connect(config={"threads":1})
    for name,path in (("v","videos/index.parquet"),("s","splits.parquet")):
        db.from_parquet(str(video.BASE/path)).create_view(name)
    return db


def sources():
    with connection()as db:
        rows=db.sql("""
            select v.sequence,s.split,v.num_frames,v.fps,v.width,v.height,v.sha256
            from s join v using (sequence)
            where left(v.sequence,2) in ('D_','F_') and s.official and s.start_frame=0 and not s.renumber
            order by right(v.sequence,9),v.sequence
        """).fetchall()
    assert len(rows)==126==len({r[0]for r in rows})
    assert Counter(r[1] for r in rows)=={"train":88,"val":19,"test":19}
    assert {r[0]for r in rows if r[1]=="test"}=={r[0]for r in video.clips("soccer")}
    return [dict(seq=seq,split=part,n=n,fps=fps,width=w,height=h,digest=digest,
                 camera="top_view"if seq[0]=="D"else "wide_view")for seq,part,n,fps,w,h,digest in rows]


def filename(row):
    return INPUT/row["camera"]/"videos"/(row["seq"]+".mp4")


def output(row):
    folder=PREVIOUS if row["split"]=="test"else TAG
    return CACHE/folder/(row["seq"]+".json")


def check_file(info):
    f=filename(info)
    if file_hash(f)!=info["digest"]:
        raise ValueError("SoccerTrack/TrackBench video disagreement "+f.name)
    return f


def revision():
    return guard(PREVIOUS,[*(SOCCER/"src/football").glob("*.py"),*(SOCCER/"models").glob("*.onnx")])


def verify(data,info,rev):
    assert data["impl"]==rev and data["sport"]=="soccer" and data["mode"]=="standard"
    assert all(data[k]==info[k]for k in ("seq","n","fps","width","height","digest"))
    r=data["result"]
    assert r["fps"]==6 and r["complete"] and r["settings"]["mode"]=="standard"
    assert not r["settings"]["ocr"] and not r["settings"]["shirts"] and not r["settings"].get("views")
    assert r["info"]["width"]==info["width"] and r["info"]["height"]==info["height"]
    assert abs(r["info"]["duration"]-info["n"]/info["fps"])<.01


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--only",nargs="+")
    args=p.parse_args()
    cv.setNumThreads(1)
    rev=revision()
    guard(TAG,[HERE/"aerial_run.py",HERE/"SOCCERTRACK.md",HERE/"video.py"])
    nets=None
    t0=time.monotonic()
    clips=sources()
    if args.only and not set(args.only)<={q["seq"]for q in clips}:
        raise ValueError("unknown clip ID")
    for k,row in enumerate(clips,1):
        if args.only and row["seq"]not in args.only:
            continue
        f=check_file(row)
        p=output(row)
        if p.is_file():
            verify(load(p),row,rev)
            continue
        if row["split"]=="test":
            raise ValueError("run the TeamTrack test set first")
        if nets is None:
            nets=Vision("standard",cpu=True)
        result=run(f,dict(sport="soccer",mode="standard",ocr=False,camera="follow"),vision=nets)
        doc=dict(**row,sport="soccer",mode="standard",impl=rev,result=result)
        verify(doc,row,rev)
        save(p,doc)
        print(k,row["seq"],len(result["frames"]),round(time.monotonic()-t0,1),flush=True)
    assert rev==revision()


if __name__=="__main__":
    main()

