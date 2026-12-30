"""Collect a pinned StatsBomb sample by content, using one archive to reduce request count."""
from __future__ import annotations
import argparse
import hashlib
from pathlib import PurePosixPath
import tarfile
import time
from urllib.parse import urlsplit

from common import RAW, OUT, save
from fetch import HUDL, request, jobs, is_valid

TAGS={"stats-lists":3961,"stats-more":3535}


def desired():
    for tag,count in TAGS.items():
        items={name:dict(url=url,size=size,digest=sig)for url,name,size,sig in jobs(tag)}
        if len(items)!=count:raise ValueError("unexpected split")
        save(OUT/f"{tag}-inputs.json",items)
        yield from items.items()


def stream(items):
    waiting={}
    for name,r in items:
        sig=r["digest"]
        path=RAW/name
        url=urlsplit(r["url"])
        if not (url.scheme=="https" and url.netloc=="raw.githubusercontent.com"
                and url.path==f"/hudl/open-data/{HUDL}/"+name.removeprefix("stats360/")):
            raise ValueError("unexpected StatsBomb URL")
        if not is_valid(path,r["size"],r.get("sha256") or sig):
            waiting[name.removeprefix("stats360/")]=(path,r)
    if not waiting:
        return
    n=len(waiting)
    print("source files to collect",n,flush=True)
    start=time.monotonic()
    archive=f"https://codeload.github.com/hudl/open-data/tar.gz/{HUDL}"
    with request(archive,600)as res,tarfile.open(fileobj=res,mode="r|gz",bufsize=2**19)as tar:
        for member in tar:
            key=member.name.partition("/")[2]
            if key not in waiting:
                continue
            p,r=waiting.pop(key)
            rel=PurePosixPath(key)
            size=r["size"]
            if (not member.isfile() or size!=member.size or not 0<size<64*1024**2 or
                    ".." in rel.parts or rel.is_absolute() or not p.resolve().is_relative_to(RAW.resolve())):
                raise ValueError("bad source member")
            with tar.extractfile(member)as f:
                payload=f.read(size+1)
            if (len(payload)!=size or hashlib.sha1(f"blob {size}\0".encode()+payload).hexdigest()!=r["digest"] or
                    r.get("sha256")and hashlib.sha256(payload).hexdigest()!=r["sha256"]):
                raise ValueError("bad source digest")
            p.parent.mkdir(parents=True,exist_ok=True)
            tmp=p.with_suffix(".work")
            tmp.write_bytes(payload)
            tmp.replace(p)
            if (n-len(waiting))%250==0 or not waiting:
                print(n-len(waiting),"/",n,round(time.monotonic()-start,2),flush=True)
            if not waiting:
                break
    if waiting:
        raise ValueError("archive incomplete")


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.parse_args()
    stream(desired())

