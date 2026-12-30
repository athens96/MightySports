"""Independently verify the 360 source tree. Do not silently fix damaged files."""
from __future__ import annotations

from common import RAW,OUT,load,save
from fetch import is_valid
from snapshots import inventory


def inspect():
    selected=inventory()
    bad=[]
    inputs=load(OUT/"stats360-inputs.json")
    for i,(path,source) in enumerate(sorted(inputs.items()),1):
        f=RAW/path
        if not is_valid(f,source["size"],source["digest"]) or f.stem not in selected:
            raise ValueError(f"wrong object {path}")
        raw=f.read_bytes()
        zeros=raw.count(b"\0")
        if zeros:
            info=dict(path=path,key=f.stem,size=len(raw),source=source["digest"],
                      first=raw.find(b"\0"),last=raw.rfind(b"\0"),zeros=zeros)
            bad.append(info)
            print("damaged published blob",info,flush=True)
        if i%100==0:
            print("checked",i,flush=True)
    assert len(inputs)==852
    save(OUT/"snapshot-integrity.json",dict(matches=len(selected),verified=len(inputs),damaged=bad))
    print("done",len(inputs),len(bad),flush=True)


if __name__=="__main__":
    inspect()
