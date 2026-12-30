"""Author-released graph benchmark. No credentials, provider form, or raw PFF feed."""
from __future__ import annotations

import hashlib
from urllib.parse import urlencode
from urllib.request import urlopen
from zipfile import ZipFile
from lxml import html

from common import RAW, OUT, file_hash, save

HOST="https://drive.usercontent.google.com/download"
FID="1OaXGBKboqjjrnnfuT0H7SeToddlY7xi5"
LINK=HOST+"?id="+FID+"&export=download"
NAME="samba/curated_dataset_wc22.zip"
SIZE=1760841872
PIN="1998c8b687769182792780200ee0f9a1406dc5346a59369ffe52c4a71808b3d8"
SOURCE=RAW/NAME


def require(ok,message):
    if not ok:
        raise ValueError("SambaGraph "+str(message))


def request():
    with urlopen(LINK,timeout=45) as response:
        if response.headers.get_content_type()!="text/html":return LINK
        page=html.fromstring(response.read(16384))
        form,=page.xpath("//form")
        require(SOURCE.name in page.text_content()and form.get("action")==HOST and form.get("method")=="get",
                "unrecognized large-file response")
        values={x.get("name"):x.get("value")for x in form.xpath('.//input[@type="hidden"]')}
        require(set(values)=={"id","export","confirm","uuid"}and values["id"]==FID and
                values["export"]=="download","unexpected form")
        return HOST+"?"+urlencode(values)


def obtain(signed):
    require(signed==PIN,"known public data edition")
    SOURCE.parent.mkdir(parents=True,exist_ok=True)
    temp=SOURCE.with_suffix(".part")
    require(all(t.resolve().is_relative_to(RAW.resolve())and not t.is_symlink()for t in (temp,SOURCE)),
            "private cache path")
    if not SOURCE.exists():
        with urlopen(request(),timeout=120)as r,temp.open("wb")as f:
            require(r.status==200 and r.headers.get_content_type()in ("application/zip","application/octet-stream")and
                    SOURCE.name in r.headers.get("Content-Disposition",""),"benchmark archive")
            n=0
            sig=hashlib.sha256()
            while data:=r.read(4*1024**2):
                require(n or data[:4]==b"PK\x03\x04","ZIP")
                n+=len(data)
                require(n<=SIZE,"unexpected archive size")
                f.write(data)
                sig.update(data)
                if n%(256*1024**2)==0:print(n,"bytes",flush=True)
            require(n==SIZE and sig.hexdigest()==signed,"changed data")
        with ZipFile(temp)as z:
            require(10000<len(z.infolist())<50000 and sum(r.file_size for r in z.infolist())<40*1024**3,
                    "benchmark directory")
        temp.replace(SOURCE)
    digest=file_hash(SOURCE)
    require(SOURCE.stat().st_size==SIZE and signed==digest,"source hash")
    save(OUT/"samba-inputs.json",{NAME:dict(url=LINK,size=SIZE,digest=digest)})
    print(SOURCE.name,SIZE,digest,flush=True)


def restore(selected):
    require(set(selected)=={NAME},"selection")
    item=selected[NAME]
    require(item["url"]==LINK and item["size"]==SIZE and item["digest"]==item["sha256"],"version")
    obtain(item["sha256"])


if __name__=="__main__":
    obtain(PIN)

