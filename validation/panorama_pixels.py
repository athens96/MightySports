"""Compare the actual BGR inputs to an uninterrupted stream of native-size time steps."""
from __future__ import annotations

from collections import Counter
import hashlib
import subprocess
import time

from common import CACHE, HERE, SOCCER, guard, load, save
from football.media import decode, probe, local_source
import panorama_media as m

TAG = "panorama-ticks"
HZ = (6, 10)


def revision():
    return guard(TAG,[HERE/p for p in ("PANORAMA.md","panorama_media.py","panorama_pixels.py")]
                 +[SOCCER/"src/football/media.py"])


def source_ids(n, hz, offset, count):
    if not 0 <= offset < 2_000_000 or hz not in HZ:
        raise ValueError("unexpected track timing")
    return [min(n-1,max(0,(i*1_000_000-offset*hz)//(40_000*hz))) for i in range(count)]


def native(path, info, length):
    w,h=info["sampleWidth"],info["sampleHeight"]
    size=w*h*3
    args=["ffmpeg","-nostdin","-v","error","-threads","3",*local_source(path),"-map","0:V:0","-an","-sn","-dn",
          "-vf",f"scale={w}:{h}:flags=bicubic","-fps_mode","passthrough","-pix_fmt","bgr24","-threads","2",
          "-f","rawvideo","pipe:1"]
    stamps=[]
    with subprocess.Popen(args,stdout=subprocess.PIPE,bufsize=size*2) as p:
        try:
            with p.stdout:
                while frame:=p.stdout.read(size):
                    if len(frame)!=size or len(stamps)>=length:
                        raise ValueError("unverified reference frame")
                    stamps.append(hashlib.sha256(frame).digest())
            if p.wait() or len(stamps)!=length:
                raise ValueError("native frame count")
        finally:
            if p.poll() is None:
                p.kill()
    return stamps


def verify(original, observed, hz, offset):
    n=len(original)
    indices=source_ids(n,hz,offset,len(observed))
    if len(indices) not in tuple(range((n*hz+24)//25-1, (n*hz+24)//25+1)):
        raise ValueError("unexpected sample count")
    counts=Counter(original)
    for k,(i,value) in enumerate(zip(indices,observed,strict=True)):
        if original[i]!=value:
            matches=[j for j,q in enumerate(original) if q==value]
            raise ValueError(("wrong source image",hz,k,i,matches[:6]))
    return dict(count=len(indices),unique=len(set(indices)),duplicate=len(indices)-len(set(indices)),
                lead=sum(i*1_000_000 < offset*hz for i in range(len(indices))),
                ambiguous=sum(counts[v]>1 for v in observed),last=indices[-1],
                naive=sum(i!=k*25//hz for k,i in enumerate(indices)),
                digest=hashlib.sha256(b"".join(observed)).hexdigest())


def target(key):
    return CACHE/TAG/(key+".json")


def verify_clip(meta,rev):
    clock=m.timing(meta)
    path=m.filename(meta["seq"])
    info=probe(path)
    native_images=native(path,info,meta["n"])
    modes={}
    for hz in HZ:
        observed=[]
        for k,(t,image) in enumerate(decode(path,info,hz,0.,info["duration"])):
            if abs(t-k/hz)>.000051:
                raise ValueError("nominal clock")
            observed.append(hashlib.sha256(image).digest())
        modes[str(hz)]=verify(native_images,observed,hz,clock["offset"])
    return dict(meta=meta,rev=rev,clock=clock,modes=modes,unique=len(set(native_images)),
                source=hashlib.sha256(b"".join(native_images)).hexdigest())


def read(meta,rev):
    record=load(target(meta["seq"]))
    if record["meta"]!=meta or record["rev"]!=rev:
        raise ValueError("different clock file")
    return record


def main():
    start=time.monotonic()
    rev=revision()
    for key,meta in m.media().items():
        if not target(key).exists():
            save(target(key),verify_clip(meta,rev))
        row=read(meta,rev)
        print(key,row["clock"]["offset"],[(r["count"],r["duplicate"],r["ambiguous"],r["naive"])
                                         for r in row["modes"].values()],round(time.monotonic()-start,2),flush=True)
    if rev!=revision():
        raise ValueError("selector changed")


if __name__=="__main__":
    main()

