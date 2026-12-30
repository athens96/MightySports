"""Bounded, resumable HTTPS reads from the SSAC 2023 public data release."""
from __future__ import annotations
from time import monotonic
from urllib.request import Request,urlopen

from common import RAW,OUT,file_hash,load,save
from fetch import HEAD

HOST="https://ussf-ssac-23-soccer-gnn.s3.us-east-2.amazonaws.com"
PREFIX=HOST+"/public/counterattack/"
SOURCE={"women":(2130701271,"47529a9fcbdbb2b16b3df8812842412a-125"),
        "men":(2153513075,"7aecb8a1eecb9a5ceac5c127ccbe2049-126")}
TAG="ussf"
BLOCK=32*1024*1024


def get(group,progress=False):
    size,etag=SOURCE[group]
    name=group+"_imbalanced.pkl"
    url=PREFIX+name
    path=RAW/TAG/name
    tmp=path.with_suffix(".part")
    path.parent.mkdir(exist_ok=True,parents=True)
    timer=monotonic()
    if not path.is_file():
        start=tmp.stat().st_size if tmp.exists() else 0
        if start>size:
            raise ValueError("oversized download")
        with tmp.open("ab")as stream:
            while start<size:
                stop=min(size,start+BLOCK)-1
                section=f"{start}-{stop}"
                q=Request(url,headers={**HEAD,"Range":"bytes="+section,"If-Match":'"'+etag+'"'})
                with urlopen(q,timeout=90)as response:
                    h=response.headers
                    if (response.status!=206 or response.geturl()!=url or h.get("Content-Range")!=f"bytes {section}/{size}"
                        or h.get("ETag")!='"'+etag+'"' or int(h["Content-Length"])!=stop-start+1):
                        raise ValueError("different public archive")
                    body=response.read(stop-start+2)
                if len(body)!=stop-start+1:
                    raise ValueError("short payload")
                stream.write(body)
                stream.flush()
                start=stop+1
                if progress and (start%BLOCK==0 and start//BLOCK%4==1 or start==size):
                    print(group,start,size,round(monotonic()-timer,2),flush=True)
        tmp.replace(path)
    if path.stat().st_size!=size:
        raise ValueError("wrong size")
    with path.open("rb")as stream:
        if stream.read(2)!=b"\x80\x04":
            raise ValueError("unknown format")
    return path.relative_to(RAW).as_posix(),dict(url=url,size=size,digest=file_hash(path),etag=etag)


if __name__=="__main__":
    result=dict(get(k,True)for k in SOURCE)
    out=OUT/f"{TAG}-inputs.json"
    if out.exists() and result!=load(out):
        raise ValueError("pinned source changed")
    save(out,result)
    print(result,flush=True)

