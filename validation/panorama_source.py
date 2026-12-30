"""Restore only the cited small, public, hash-pinned SoccerTrack v2 annotations."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import re
from urllib.request import urlopen

from common import RAW, OUT, file_hash, save
from fetch import is_valid

HOST = "https://drive.usercontent.google.com/download"
RELEASE = "325bd4c57ee8e135ab652f3921d274526ada496b"
INDEX = "https://drive.google.com/drive/folders/1N2Qx2qkFgRtpbHitl2Vh6sLVYGgqkWwn?usp=sharing"


def download(item):
    name,record=item
    target=(RAW/name).resolve()
    url=record["url"]
    size=record["size"]
    if not (target.is_relative_to((RAW/"panorama").resolve()) and 0<size<7_000_000
            and re.fullmatch(re.escape(HOST)+r"\?id=[0-9a-zA-Z_-]{25,45}&export=download",url)):
        raise ValueError("unrecognized public file")
    def matches(p):
        return is_valid(p,size,record["digest"]) and file_hash(p)==record["sha256"]
    target.parent.mkdir(parents=True,exist_ok=True)
    if target.exists():
        if not matches(target):
            raise ValueError("different local data "+name)
        return name
    part=target.with_name(target.name+".partial")
    with urlopen(url,timeout=90) as response:
        if response.status!=200 or response.headers.get_content_type()=="text/html":
            raise ValueError("public data temporarily unavailable")
        data=response.read(size+1)
    if len(data)!=size:
        raise ValueError("unexpected file size "+name)
    part.write_bytes(data)
    if not matches(part):
        raise ValueError("public file changed "+name)
    part.replace(target)
    print(name,size,flush=True)
    return name


def restore(entries,workers=2):
    with ThreadPoolExecutor(min(2,workers)) as pool:
        if set(pool.map(download,entries.items()))!=set(entries):
            raise ValueError("incomplete download")
    save(OUT/"panorama-inputs.json",{p:{k:v[k]for k in ("url","digest","size")} for p,v in entries.items()})

