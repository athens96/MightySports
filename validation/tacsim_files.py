"""Check a trajectory release for usable ground truth. This is not a scored competition."""
from __future__ import annotations

from collections import Counter
import hashlib
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen
from zipfile import ZipFile

from lxml import html
import numpy as np

from common import HERE,RAW,OUT,guard,file_hash,load,save

HOST="https://drive.usercontent.google.com/download"
PARTS={
    "Train":("1s5f36PqoowEfrS7ePYhNLGersMTWkeWk",10756),
    "Validation":("1iYNPI1uu6HVkaZi2xuVI_IV7T6SLRxKx",2304),
    "Test":("19pVgjq79aleXurpMfAFAMLWIweBeBKRX",2304),
}
TAG="tacsim-structure"
HEADER=[f"{name}_{axis}"for name in [*(f"player_{i}"for i in range(1,12)),"ball"]for axis in ("x","y")]
ACTIONS=[f"player_{i}_action"for i in range(1,12)]


def require(ok,message):
    if not ok:
        raise ValueError("TacSIm "+message)


def names(part):
    key,n=PARTS[part]
    return "tacsim/"+part+".zip",HOST+"?id="+key+"&export=download",n


def restore(selected):
    """Read the three public byte-pinned archives without executing or unpacking files."""
    require(set(selected)=={names(p)[0]for p in PARTS},"selection")
    for part,(key,_)in PARTS.items():
        rel,url,n=names(part)
        info=selected[rel]
        size=info["size"]
        require(0<size<126_000_000 and info["url"]==url and info["digest"]==info["sha256"],"input edition")
        where=RAW/rel
        where.parent.mkdir(parents=True,exist_ok=True)
        require(where.resolve().is_relative_to(RAW.resolve()) and not where.is_symlink(),"source path")
        if not where.exists():
            with urlopen(url,timeout=150) as reply:
                if reply.headers.get_content_type()=="text/html":
                    # Drive's public large-file download form, for these three ZIPs only.
                    page=html.fromstring(reply.read(16384))
                    form,=page.xpath("//form")
                    require(where.name in page.text_content() and form.get("action")==HOST and
                            form.get("method")=="get","unrecognized response")
                    fields={k.get("name"):k.get("value")for k in form.xpath('.//input[@type="hidden"]')}
                    require(set(fields)=={"id","export","confirm","uuid"} and fields["id"]==key and
                            fields["export"]=="download","download fields")
                    with urlopen(HOST+"?"+urlencode(fields),timeout=150)as large:
                        data=large.read(size+1)
                else:
                    data=reply.read(size+1)
            require(len(data)==size and hashlib.sha256(data).hexdigest()==info["sha256"],"different archive")
            with where.open("xb")as handle:
                handle.write(data)
        require(where.stat().st_size==size and file_hash(where)==info["sha256"],"local archive")
    save(OUT/"tacsim-inputs.json",{k:{p:r[p]for p in ("size","url","digest")}for k,r in selected.items()})


def read_member(b,part):
    lines=b.decode("utf-8-sig").splitlines()
    fields=HEADER if part=="Test"else HEADER+ACTIONS
    require(lines and lines[0].split(",")==fields,"columns")
    n=1 if part=="Test"else 100
    require(len(lines)==n+1 and all(row.count(",")+1==len(fields) for row in lines[1:]),"rows")
    a=np.loadtxt(lines[1:],delimiter=",",ndmin=2,dtype="<f8")
    require(a.shape==(n,len(fields)) and np.isfinite(a).all(),"trajectory values")
    actions=a[:,len(HEADER):]
    require(np.all(actions==np.floor(actions)),"discrete action columns")
    return a[:,:len(HEADER)].reshape(n,12,2),actions


def read_part(label):
    rel,url,n=names(label)
    totals=Counter()
    seen=set()
    starts=set()
    actions=set()
    with ZipFile(RAW/rel)as z:
        entries=[label+f"/{i:05d}.csv"for i in range(1,n+1)]
        require(sorted(z.namelist())==[label+"/"]+entries,"membership or numbering")
        for name in entries:
            record=z.getinfo(name)
            require(0<record.file_size<1000000 and not record.flag_bits&1,"archive item")
            x,u=read_member(z.read(record),label)
            actions.update(np.unique(u).astype(int).tolist())
            # Count identical coordinate sequences even if the CSV or action columns differ.
            buf=np.ascontiguousarray(x)
            buf[buf==0]=0.0
            seen.add(hashlib.sha256(buf.tobytes()).digest())
            starts.add(hashlib.sha256(buf[0].tobytes()).digest())
            outside=np.any(np.abs(x)>[1.,.42],axis=2)
            totals.update(files=1,ticks=len(x),points=outside.size,steps=len(x)-1,
                          outside=int(outside.sum()),playerOutside=int(outside[:,:11].sum()),
                          ballOutside=int(outside[:,11].sum()),outsideFrames=int(outside.any(axis=1).sum()),
                          moves=int(u.size))
    values=dict(**totals,columns=len(HEADER)+(0 if label=="Test"else len(ACTIONS)),
                patterns=len(seen),starts=len(starts),actionCodes=sorted(actions))
    return values,starts


def path():
    return OUT/TAG/"structure.json"


def signature():
    rev=guard(TAG,[HERE/"tacsim_files.py"])
    return dict(code=rev,sources={k:file_hash(RAW/names(k)[0])for k in PARTS})


def report():
    rows={}
    earlier=set()
    for k in PARTS:
        data,starts=read_part(k)
        rows[k]=dict(**data,sharedStarts=len(earlier & starts))
        earlier.update(starts)
        print(k,rows[k],flush=True)
    return rows


def collect():
    q=load(path())
    require(q["signature"]==signature(),"different public inputs")
    return q["data"]


def table(d):
    return [dict(part=k,**{p:v for p,v in r.items()if p!="actionCodes"},codes=" ".join(map(str,r["actionCodes"])))
            for k,r in d.items()]


if __name__=="__main__":
    info=signature()
    if not path().exists():
        rows=report()
        require(info==signature(),"changed archives")
        save(path(),dict(signature=info,data=rows))
    print("checked",sum(row["files"] for row in collect().values()))

