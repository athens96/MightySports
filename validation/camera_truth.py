"""Ground truth has a separate I/O path from blind pitch proposals."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from hashlib import sha256
import numpy as np

from common import CACHE,HERE,OUT,load,file_hash
from camera_inventory import require
import camera_inventory as source
import camera_predict as image
import camera_candidates as options
import field_truth as field

SCALE=np.diag([.75,.75,1.])


@dataclass
class Measure:
    name:str
    jpeg:str
    pixels:np.ndarray
    metres:np.ndarray
    segments:dict
    rejected:int
    info:dict


def mask(marks):
    lines={k:v for k,v in marks.items() if k in field.SEGMENTS}
    retained={k:v for k,v in lines.items()if all(-.03<=p[a]<=1.03 for p in v for a in ("x","y"))}
    return (*field.annotated(retained),len(lines)-len(retained))


def reference(z,kind,r):
    segments,pixels,metres,rejected=mask(source.markings(z,kind,r["i"]))
    return Measure(f"{source.key(kind,r['i'])}.jpg",r["hash"],pixels,metres,segments,rejected,r)


def batches(kind,device,partial=False):
    require(kind in source.GROUPS,"unexpected photo split")
    info=list(source.read(kind,source.version()))
    code=options.version()
    sig=image.signature(kind,device,image.version())
    with source.archive(kind,True)as z:
        done=0
        for part in image.pieces(kind):
            if partial and not options.path(kind,part).is_file():break
            rows=options.read(kind,part,code,sig)
            i=int(part)*image.GROUP
            labels=[reference(z,kind,r)for r in info[i:i+len(rows)]]
            for target,proposal in zip(labels,rows,strict=True):
                require(proposal["jpeg"]==target.jpeg and proposal["name"]==target.name,"misaligned photograph")
            done+=len(labels)
            yield part,rows,labels
        require(done==len(info)or partial,"missed photos")


def distance(h,pixels,metres):
    require(len(pixels)==len(metres) and h is not None,"projection without image")
    if not len(metres):return np.empty(0)
    u=field.warp(h,pixels)
    err=np.linalg.norm(u-metres,axis=1)
    require(np.isfinite(err).all(),"invalid projection")
    return err


def categories(err):
    return np.where(err<=2,0,np.where(err<=5,1,2)).astype(np.int32)


def digest(kind):
    chain=sha256()
    for part in image.pieces(kind):
        chain.update(file_hash(options.path(kind,part)).encode("ascii"))
    return chain.hexdigest()

