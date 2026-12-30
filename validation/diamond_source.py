"""Fetch two public BaseballCV archives. Use the locked inventory for subsequent reproduction."""
from zipfile import ZipFile
from pathlib import Path
import argparse
import hashlib

from common import OUT,RAW,save,load,file_hash
from fetch import request,metadata,fetch

TAG="baseballcv"
COMMIT="35ae39a8f9305347d6a12ed9620e81395d75916f"
SOURCE="https://raw.githubusercontent.com/BaseballCV/BaseballCV/"+COMMIT+"/datasets/"
JOBS={"baseball":("yolo",1833732480),"baseball_rubber_home_glove_COCO":("COCO",1422953806)}


def acquire(name):
    fmt,n=JOBS[name]
    key=f"datasets/{fmt}/{name}.txt"
    tree=metadata("ballCV2-tree",f"https://api.github.com/repos/BaseballCV/BaseballCV/git/trees/{COMMIT}?recursive=1")
    assert tree["sha"]==COMMIT
    info=next(a for a in tree["tree"] if a["path"]==key)
    link=f"{TAG}/{name}.txt"
    text=SOURCE+fmt+"/"+name+".txt"
    if fetch((text,link,info["size"],info["sha"]))=="failed":
        raise ValueError("source pointer unavailable")
    url=(RAW/link).read_text().strip()
    if not url.startswith("https://data.balldatalab.com/index.php/s/")or not url.endswith("/download/"+name+".zip"):
        raise ValueError("unknown archive host")
    location=f"{TAG}/{name}.zip"
    archive=RAW/location
    if not archive.is_file():
        tmp=archive.with_suffix(".partial")
        with request(url,180)as stream, tmp.open("wb")as f:
            if stream.status!=200 or stream.headers.get_content_type()!="application/zip":
                raise ValueError("unexpected content")
            while buf:=stream.read(2**20):
                f.write(buf)
                if f.tell()>n:
                    raise ValueError("unexpected payload size")
                if f.tell()%(256*2**20)==0:
                    print(name,f.tell(),flush=True)
        if tmp.stat().st_size!=n:
            raise ValueError("truncated download")
        tmp.replace(archive)
    if archive.stat().st_size!=n:
        raise ValueError("wrong size")
    with ZipFile(archive)as z:
        members=z.infolist()
        if (len(members)!=len(set(z.namelist()))or sum(i.file_size for i in members)>5_000_000_000
                or any(i.file_size>200_000_000 or i.filename.startswith("/") or ".."in Path(i.filename).parts for i in members)):
            raise ValueError("wrong archive")
        if z.testzip() is not None:
            raise ValueError("member CRC failure")
    digest=file_hash(archive)
    print(name,len(members),digest,flush=True)
    return {link:dict(url=text,size=info["size"],digest=info["sha"]),location:dict(url=url,size=n,digest=digest)}


if __name__=="__main__":
    items={}
    for key in JOBS:
        items.update(acquire(key))
    f=OUT/(TAG+"-inputs.json")
    if f.exists() and load(f)!=items:
        raise ValueError("published bytes changed since original download")
    save(f,items)

