"""Preserve original per-source list ordering and bytes in a sorted download manifest."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path


def filename(tag):
    if not tag or not tag.isascii() or not tag.replace("-","").isalnum():
        raise ValueError("invalid group name")
    return "team-reference.json" if tag=="teamcsv" else tag+"-inputs.json"


def included(tag,selection):
    if tag=="teamcsv":
        rows={Path(p).stem:dict(url=q["url"],source=q["member"],crc32=q["crc"],sha256=q["sha256"])
              for p,q in selection.items()}
        if len(rows)!=len(selection):
            raise ValueError("duplicate CSV stem")
        return rows
    return {p:{k:q[k]for k in ("url","size","digest","etag","member")if k in q}
            for p,q in selection.items()}


def encoded(rows,style):
    if style not in ("compact","indented"):
        raise ValueError("unsupported list style")
    conf={"indent":1} if style=="indented"else {"separators":(",",":")}
    return (json.dumps(rows,ensure_ascii=False,allow_nan=False,**conf)+"\n").encode()


def description(path):
    payload=path.read_bytes()
    rows=json.loads(payload)
    if not rows:
        raise ValueError("empty file list")
    order={k:i for i,k in enumerate(sorted(rows))}
    slots=[order[k]for k in rows]
    cols=list(next(iter(rows.values())))
    if not all(list(v)==cols for v in rows.values()):
        raise ValueError("inconsistent list keys")
    styles=[k for k in ("compact","indented")if encoded(rows,k)==payload]
    if len(styles)!=1:
        raise ValueError("unsupported source list layout")
    return dict(style=styles[0],order=slots if slots!=sorted(slots)else [],fields=cols,
            sha256=hashlib.sha256(payload).hexdigest())


def build(tag,selection,layout):
    found=included(tag,selection)
    if layout is None:
        # Older manifests do not describe the original serialization.
        return encoded(found,"compact")
    order=layout["order"]
    if not isinstance(order,list):
        raise ValueError("missing order")
    names=sorted(found)
    if order:
        if not all(type(i)is int for i in order)or sorted(order)!=list(range(len(names))):
            raise ValueError("invalid source permutation")
        names=[names[i] for i in order]
    fields=layout["fields"]
    if not (isinstance(fields,list) and fields and len(set(fields))==len(fields)
            and all(set(q)==set(fields)for q in found.values())):
        raise ValueError("missing source fields")
    rows={p:{k:found[p][k]for k in fields}for p in names}
    content=encoded(rows,layout["style"])
    if hashlib.sha256(content).hexdigest()!=layout["sha256"]:
        raise ValueError("different source list "+tag)
    return content


def write(folder,tag,selection,layout):
    result=build(tag,selection,layout)
    path=folder/filename(tag)
    tmp=path.with_suffix(".partial")
    if tmp.is_symlink()or path.is_symlink():
        raise ValueError("unexpected link in output")
    if path.is_file() and path.read_bytes()==result:
        return
    tmp.write_bytes(result)
    tmp.replace(path)

