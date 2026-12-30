"""Retrieve one pinned public tennis archive and validate only the named statistical tables."""
from __future__ import annotations

import hashlib
from tempfile import TemporaryFile
from zipfile import ZipFile

from common import OUT, RAW, save
from fetch import HAWK_VERSION, is_valid, jobs, request

TAG="hawkeye"
URL=f"https://codeload.github.com/seracio/hawkeye/zip/{HAWK_VERSION}"
LIMIT=75*1024*1024


def unpack(selected):
    if len(selected)!=1614 or sum(v["size"]for v in selected.values())!=208039813:
        raise ValueError("different edition")
    prefix="hawkeye-"+HAWK_VERSION+"/"
    todo={}
    for name,q in selected.items():
        if not name.startswith("hawkeye/")or not q["url"].endswith(HAWK_VERSION+"/"+name[8:]):
            raise ValueError("unexpected rally file")
        target=RAW/name
        if not target.resolve().is_relative_to((RAW/TAG).resolve()):
            raise ValueError("invalid target")
        if not is_valid(target,q["size"],q.get("sha256",q["digest"])):
            todo[prefix+name[8:]]=(target,q)
    if not todo:
        return
    with TemporaryFile()as bundle:
        with request(URL,timeout=140)as response:
            while block:=response.read(1024*1024):
                if bundle.write(block)!=len(block)or bundle.tell()>LIMIT:
                    raise ValueError("bad archive length")
        print("downloaded",bundle.tell(),flush=True)
        bundle.seek(0)
        with ZipFile(bundle)as z:
            if (len(z.infolist())!=len(set(z.namelist()))or not todo.keys()<=set(z.namelist())):
                raise ValueError("archive inventory mismatch")
            for source,(target,q)in todo.items():
                info=z.getinfo(source)
                size=q["size"]
                if info.file_size!=size or info.is_dir()or size>10*1024*1024:
                    raise ValueError("different rally table")
                item=z.read(info)
                git=hashlib.sha1(f"blob {size}\0".encode()+item).hexdigest()
                if q["digest"]!=git or ("sha256"in q and q["sha256"]!=hashlib.sha256(item).hexdigest()):
                    raise ValueError("source changed "+source)
                target.parent.mkdir(parents=True,exist_ok=True)
                partial=target.with_suffix(".part")
                partial.write_bytes(item)
                partial.replace(target)
    print("verified",len(todo),flush=True)


if __name__=="__main__":
    expected={k:dict(url=u,size=n,digest=s)for u,k,n,s in jobs(TAG)}
    unpack(expected)
    save(OUT/(TAG+"-inputs.json"),expected)

