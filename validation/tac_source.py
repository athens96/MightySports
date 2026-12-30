"""Validate the two parts of TACDEC. Kassab et al. MMSys 2024, doi:10.1145/3625468.3652166."""
from __future__ import annotations

from collections import Counter
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import re
import tempfile
import time
from zipfile import ZipFile

import numpy as np

from common import RAW,OUT,CACHE,HERE,SOCCER,load,save,guard,file_hash
from football.media import probe
from score_video import pts

FOLDER=RAW/"tacdec"
VIDEOS=FOLDER/"videos.zip"
LABELS=FOLDER/"labels.zip"
PIN={VIDEOS:"03d920510ad6bff627952582690a81ec4ef6155c86e174b20d582bfcbcf4dddc",
     LABELS:"1f11b88e2a3750d907d8251ff9c131ea598a64178983b8aa233be0065d6e1266"}
KEY=r"[1-9][0-9]*_[a-z0-9]+"
TAG="tac-index"
INDEX=CACHE/TAG/"sources.json"


def labels():
    if file_hash(LABELS)!=PIN[LABELS]:
        raise ValueError("wrong labels")
    records={}
    with ZipFile(LABELS) as z:
        for p in z.infolist():
            if p.is_dir():
                continue
            if not re.fullmatch("labels/("+KEY+r")\.json",p.filename)or p.file_size>50000:
                raise ValueError("unexpected label")
            obj=json.loads(z.read(p))
            meta=obj["metadata"]
            key=f'{meta["game_id"]}_{meta["clip_id"]}'
            if not (key==obj["id"]==Path(p.filename).stem and key not in records):
                raise ValueError("id mismatch")
            fmt=obj["media_attributes"]
            if (fmt["width"],fmt["height"],fmt["frame_rate"],fmt["mime_type"])!=(1280,720,25,"video/mp4"):
                raise ValueError("video characteristics")
            events=[]
            for e in sorted(obj["events"],key=lambda q:q["frame_start"]):
                a,b=e["frame_start"],e["frame_end"]
                if not (type(a)is type(b)is int and 1<=a<=b<=fmt["frame_count"]+1):
                    raise ValueError("invalid interval")
                if events and a<=events[-1]["end"]:
                    raise ValueError("overlap")
                match=re.fullmatch("tackle-(live|replay)(-incomplete)?",e["type"])
                if not match:
                    raise ValueError("unknown event")
                events.append(dict(start=a,end=b,kind=match[1],partial=bool(match[2])))
            if not events:
                raise ValueError("empty labels")
            records[key]=dict(year=int(meta["date"][:4]),game=meta["game_id"],n=fmt["frame_count"],events=events)
    if len(records)!=425 or sum(len(q["events"])for q in records.values())!=836:
        raise ValueError("unexpected dataset version")
    games={}
    for r in records.values():
        games.setdefault(r["game"],r["year"])
        if games[r["game"]]!=r["year"]:
            raise ValueError("year overlap")
    if Counter(games.values())!={2021:70,2022:176}:
        raise ValueError("unexpected season counts")
    return records


def media(z):
    table={}
    for member in z.infolist():
        name=member.filename
        if member.is_dir() or name.startswith("__MACOSX/") or name=="videos/.DS_Store":
            continue
        match=re.fullmatch("videos/("+KEY+r")\.mp4",name)
        if not match or not 0<member.file_size<=256*2**20:
            raise ValueError(("unexpected member",name,member.file_size))
        key=match[1]
        if key in table:
            raise ValueError("duplicate name")
        table[key]=member
    if len(table)!=425 or len({q.CRC for q in table.values()})!=425:
        raise ValueError("duplicate video")
    return table


@contextmanager
def temporary(z,key,expected=None):
    if not re.fullmatch(KEY,key):
        raise ValueError("invalid key")
    with tempfile.TemporaryDirectory(prefix="clip-",dir=CACHE) as directory:
        h=hashlib.sha256()
        path=Path(directory)/"input.mp4"
        with z.open("videos/"+key+".mp4") as f,path.open("xb")as g:
            while mark:=f.read(2**20):
                h.update(mark)
                g.write(mark)
                if g.tell()>256*2**20:
                    raise ValueError("unexpected size")
        digest=h.hexdigest()
        if expected and expected!=digest:
            raise ValueError("changed file")
        yield path,digest


def clocks(path,key,n):
    ticks=pts(key,n,path)
    if not np.array_equal(ticks,40000*np.arange(n)):
        raise ValueError(("not constant 25Hz",key,ticks[:3],ticks[-3:]))
    return ticks


def revision():
    return guard(TAG,[HERE/f for f in ("tac_source.py","TACDEC.md","score_video.py")]+[
                      SOCCER/"src/football/media.py"])


def sources():
    data=load(INDEX)
    if data["revision"]!=revision() or data["digest"]!=PIN[VIDEOS] or len(data["clips"])!=425:
        raise ValueError("index changed")
    return data["clips"]


def run():
    t=time.monotonic()
    sig=revision()
    refs=labels()
    if file_hash(VIDEOS)!=PIN[VIDEOS]:
        raise ValueError("wrong archive")
    index=[]
    with ZipFile(VIDEOS)as z:
        clips=media(z)
        if set(clips)!=refs.keys():
            raise ValueError("unmatched video")
        for j,key in enumerate(sorted(clips),1):
            item=refs[key]
            with temporary(z,key)as (path,digest):
                info=probe(path)
                n=item["n"]
                times=clocks(path,key,n)
                if not (info["sampleWidth"]==1280 and info["sampleHeight"]==720
                        and abs(info["duration"]-n/25)<.001):
                    raise ValueError((key,info,n))
            index.append(dict(key=key,year=item["year"],game=item["game"],digest=digest,n=n,
                              crc=f"{clips[key].CRC:08x}",duration=info["duration"]))
            if j==1 or not j%25:
                print(j,key,n,int(times[-1]),round(time.monotonic()-t,1),flush=True)
    assert len({r["digest"]for r in index})==len(index)
    assert sum(r["n"] for r in index)==271902
    save(INDEX,dict(revision=sig,digest=PIN[VIDEOS],clips=index))
    print("years",Counter(r["year"]for r in index),flush=True)


if __name__=="__main__":
    run()

