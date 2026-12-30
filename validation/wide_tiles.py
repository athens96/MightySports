"""Native resolution player-only experiment. Reads media and clocks, never labels."""
from __future__ import annotations

import argparse
import hashlib
import re
import subprocess
import tempfile
import time

import cv2 as cv
import numpy as np

from common import CACHE, HERE, SOCCER, file_hash, guard, load, save
from football.net import Vision, Network, MODELS
from football.tracks import shirt
import panorama_media as media
import panorama_pixels as pixels

TAG = "wide-tiles"
HZ = 6
PARTS = ("whole","tiles")
GAME = media.GAMES


def revision():
    return guard(TAG,[HERE/k for k in ("PANORAMA_LAB.md","wide_tiles.py","panorama_pixels.py","panorama_media.py",
        "panorama_items.json")] + [SOCCER/"src/football"/k for k in ("tracks.py","pitch.py","net.py")] + [MODELS/"players.onnx"])


def path(key):
    return CACHE/TAG/(key+".json")


def clock(meta):
    row=pixels.read(meta,pixels.revision())
    used=row["modes"][str(HZ)]
    steps=pixels.source_ids(meta["n"],HZ,row["clock"]["offset"],used["count"])
    indices=[k for k in steps if k>0]
    if len(indices)!=used["unique"]-1 or any(k>=j for k,j in zip(indices,indices[1:])):
        raise ValueError("source IDs not increasing")
    return [(i,k) for i,k in enumerate(steps) if k>0]


def version(meta,rev):
    return dict(engine=rev,key=meta["seq"],video=meta["digest"],steps=len(clock(meta)),
                clock=file_hash(pixels.target(meta["seq"])))


def selector(indices):
    lo,hi=indices[0],indices[-1]
    order=sorted(set(n%25 for n in indices))
    if not (lo>0 and [i for i in range(lo,hi+1) if i%25 in order]==indices):
        raise ValueError("non-periodic selection")
    phases="+".join(f"eq(mod(n,25),{r})" for r in order)
    return f"between(n,{lo},{hi})*({phases})"


def stream(meta,indices):
    """Validate the selected frames by independently reading decoder PTS."""
    pick=selector(indices)
    name=media.filename(meta["seq"])
    w,h=meta["width"],meta["height"]
    size=w*h*3
    args=["ffmpeg","-nostdin","-hide_banner","-nostats","-v","info","-protocol_whitelist","file,pipe",
          "-threads","2","-i",str(name),"-filter_threads","1","-map","0:V:0","-an","-sn","-dn",
          "-vf",f"setpts=PTS-STARTPTS,settb=1/25,select='{pick}',showinfo=checksum=0",
          "-fps_mode","passthrough","-pix_fmt","bgr24","-threads","1","-f","rawvideo","pipe:1"]
    with tempfile.TemporaryFile() as log:
        with subprocess.Popen(args,stdout=subprocess.PIPE,stderr=log,bufsize=size*2)as proc:
            try:
                with proc.stdout as pipe:
                    for index in indices:
                        buf=pipe.read(size)
                        if len(buf)!=size:
                            raise ValueError(("truncated video",meta["seq"],index))
                        frame=np.frombuffer(buf,dtype=np.uint8).reshape(h,w,3)
                        yield index,frame
                    if pipe.read(1):
                        raise ValueError("unexpected extra image")
                if proc.wait()!=0:
                    raise ValueError("native decoder error")
            finally:
                if proc.poll() is None:
                    proc.kill()
        log.seek(0)
        times=[int(i) for i in re.findall(rb"\bn:\s*\d+\s+pts:\s*(\d+)\s",log.read())]
    if times!=indices:
        raise ValueError(("native selector or clock failed",times[:4],indices[:4]))


def regions(w,h,mode):
    if mode=="whole":
        yield (0.,float(w)),(0,0,w,h)
        return
    if mode!="tiles":
        raise ValueError("unexpected method")
    stride=w/5
    width=min(w,round(stride*1.14))
    height=min(h,max(width,round(.53*h)))
    y=max(0,min(round(.48*h-height/2),h-height))
    for i in range(5):
        x=max(0,min(round((i+.5)*stride-width/2),w-width))
        yield (i*stride,(i+1)*stride),(x,y,width,height)


def dedup(rows):
    taken=[]
    for row in sorted(rows,key=lambda a:-a[4]):
        x,y,r,b=row[:4]
        for other in taken:
            if other[5]==row[5]:
                continue
            a,c,d,e=other[:4]
            shared=max(0,min(r,d)-max(x,a))*max(0,min(b,e)-max(y,c))
            if shared>=.55*((r-x)*(b-y)+(e-c)*(d-a)-shared):
                break
        else:
            taken.append(row)
    return taken


def observe(network,frame,mode):
    h,w=frame.shape[:2]
    all_rows=[]
    for group,((lo,hi),(x,y,a,b)) in enumerate(regions(w,h,mode)):
        people,_=Vision._detect(frame[y:y+b,x:x+a],network,"players")
        for p in people:
            left,top,right,bottom=(float(v)for v in p.box)
            if lo<=x+(left+right)/2<hi:
                all_rows.append([x+left,y+top,x+right,y+bottom,float(p.conf),group])
    rows=dedup(all_rows)
    for r in rows:
        color=shirt(frame,np.asarray(r[:4]))
        r.append(None if color is None else color.tolist())
    return rows


def run(meta,rev,network):
    sig=version(meta,rev)
    key=meta["seq"]
    if file_hash(media.filename(key))!=sig["video"]:
        raise ValueError("wrong media source")
    indices=[k for _,k in clock(meta)]
    rows=[]
    start=time.monotonic()
    for i,frame in stream(meta,indices):
        parts={m:observe(network,frame,m) for m in PARTS}
        rows.append(dict(src=i,pixels=hashlib.sha256(frame).hexdigest(),**parts))
        if len(rows)%180==0:
            print(key,len(rows),round(time.monotonic()-start,2),flush=True)
    if revision()!=rev:
        raise RuntimeError("source changed")
    return dict(signature=sig,rows=rows)


def read(meta,rev):
    doc=load(path(meta["seq"]))
    if doc["signature"]!=version(meta,rev):
        raise ValueError("different inputs")
    rows=doc["rows"]
    if [r["src"] for r in rows]!=[k for _,k in clock(meta)] or any(len(r["pixels"])!=64 for r in rows):
        raise ValueError("samples missing or reordered")
    return rows


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--split",choices=media.SPLITS,action="append",required=True)
    cli.add_argument("--clips",nargs="+",choices=GAME)
    opt=cli.parse_args()
    meta=media.media()
    cv.setNumThreads(1)
    rev=revision()
    network=None
    who=set()
    start=time.monotonic()
    for split in opt.split:
        for key,m in meta.items():
            if m["split"]!=split or (opt.clips and key not in opt.clips):
                continue
            who.add(key)
            if not path(key).exists():
                network=network or Network("players",MODELS,True)
                save(path(key),run(m,rev,network))
            n=len(read(m,rev))
            print(key,split,n,round(time.monotonic()-start,2),flush=True)
    if not who or (opt.clips and set(opt.clips)!=who):
        raise ValueError("wrong clip subset")


if __name__=="__main__":
    main()

