"""Verify both product frame selectors against *every* native TACDEC frame.

Kassab et al., MMSys 2024. https://doi.org/10.1145/3625468.3652166
No frame, fingerprint or ground-truth record is included in the public report.
"""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import subprocess
import time
from zipfile import ZipFile

from common import CACHE,HERE,SOCCER,guard,load,save
from football.media import decode,local_source,probe
import tac_clock
import tac_source as src

TAG="tac-pixels"
HZ=(6,10)


def signature():
    return guard(TAG,[HERE/f for f in ("tac_pixels.py","tac_source.py","tac_clock.py","score_video.py")]+
                 [SOCCER/"src/football/media.py"])


def native(path,n):
    # Deliberately omit the product's trim, filter, FPS, seek and time-base conversion.
    cli=["ffmpeg","-nostdin","-v","error","-threads","3",*local_source(path),
         "-an","-sn","-dn","-map","0:V:0","-fps_mode","passthrough","-pix_fmt","bgr24",
         "-threads","2","-f","rawvideo","pipe:1"]
    size=1280*720*3
    frames=[]
    with subprocess.Popen(cli,stdout=subprocess.PIPE,bufsize=size*2)as proc:
        try:
            with proc.stdout:
                while buf:=proc.stdout.read(size):
                    if len(buf)!=size or len(frames)>=n:
                        raise ValueError("partial or extra native frame")
                    frames.append(hashlib.sha256(buf).hexdigest())
            if proc.wait()or len(frames)!=n:
                raise ValueError(("wrong count",len(frames),n))
        finally:
            if proc.poll()is None:
                proc.kill()
    return frames


def pair(original,samples,hz):
    known=Counter(original)
    ticks=tac_clock.source_ids(len(original),hz)
    if len(ticks)!=len(samples):
        raise ValueError("incorrect timing")
    many=0
    for t,(i,image) in enumerate(zip(ticks,samples,strict=True)):
        if not (i*hz<=t*25<(i+1)*hz):
            raise ValueError("wrong timestamp")
        if original[i]!=image:
            raise ValueError(("observed and scheduled pixels differ",t,i,hz))
        many+=known[image]>1
    return dict(checked=len(samples),ambiguous=many)


def compare(row,stream,sig):
    with src.temporary(stream,row["key"],row["digest"]) as (path,_):
        info=probe(path)
        src.clocks(path,row["key"],row["n"])
        frames=native(path,row["n"])
        out={}
        for hz in HZ:
            sampled=[]
            for j,(t,image)in enumerate(decode(path,info,hz,0.,info["duration"])):
                if abs(t-j/hz)>.000051:
                    raise ValueError("decoder time")
                sampled.append(hashlib.sha256(image).hexdigest())
            out[str(hz)]=pair(frames,sampled,hz)
    return dict(key=row["key"],media=row["digest"],original=frames,modes=out,revision=sig)


def dest(row):
    return CACHE/TAG/(row["key"]+".json")


def read(row,sig):
    res=load(dest(row))
    if (res["key"],res["media"],len(res["original"]),res["revision"])!=(
            row["key"],row["digest"],row["n"],sig):
        raise ValueError("different source")
    for hz in HZ:
        sample=res["modes"][str(hz)]
        if sample["checked"]!=tac_clock.observed(row["n"],hz) or not 0<=sample["ambiguous"]<=sample["checked"]:
            raise ValueError("wrong measurement")
    return res


def collect():
    all_rows=src.sources()
    rev=signature()
    years={2021:set(),2022:set()}
    by_game={}
    result={}
    for year in years:
        total=Counter()
        for row in all_rows:
            if row["year"]!=year:
                continue
            x=read(row,rev)
            images=x["original"]
            total.update(clips=1,frames=len(images),distinctInClip=len(set(images)))
            for hz in HZ:
                use=x["modes"][str(hz)]
                total["checked"+str(hz)]+=use["checked"]
                total["ambiguous"+str(hz)]+=use["ambiguous"]
            years[year].update(images)
            by_game.setdefault(row["game"],set()).update(images)
        total["distinctInYear"]=len(years[year])
        result[str(year)]=dict(total)
    result["common"]=len(years[2021]&years[2022])
    result["acrossMatches"]=sum(n>1 for n in Counter(p for photos in by_game.values()for p in photos).values())
    return result


def run():
    cli=argparse.ArgumentParser()
    cli.add_argument("--only",nargs="+")
    args=cli.parse_args()
    sig=signature()
    rows=src.sources()
    if args.only and set(args.only)-{o["key"]for o in rows}:
        raise ValueError("unknown id")
    started=time.monotonic()
    with ZipFile(src.VIDEOS)as z:
        src.media(z)
        for j,r in enumerate(rows,1):
            if args.only and r["key"]not in args.only:
                continue
            if not dest(r).exists():
                save(dest(r),compare(r,z,sig))
            d=read(r,sig)
            if args.only or not j%10 or j in (1,len(rows)):
                print(j,r["key"],d["modes"],round(time.monotonic()-started,2),flush=True)
    if not args.only:
        print(collect(),flush=True)


if __name__=="__main__":
    run()
