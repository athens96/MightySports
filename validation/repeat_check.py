"""Compare the results actually rerun in a separate directory, with no model or network."""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re

from verify_bundle import local_file, parse, safe, require

DEFAULT = Path(__file__).with_name("repeat_evidence.json")
TYPES = ("result","input","implementation")


def which(name):
    return "implementation" if name.endswith("-implementation.json") else (
           "input" if name.endswith("-inputs.json") else "result")


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def inspect(root,key):
    p=local_file(root,key)
    raw=p.read_bytes()
    exact=digest(raw)
    if which(key)!="input":
        return exact,exact
    content=parse(raw)
    return exact,digest(json.dumps(content,ensure_ascii=False,allow_nan=False,
                                   separators=(",",":"),sort_keys=True).encode())


def totals(keys):
    rows=Counter(which(k)for k in keys)
    return {k:rows[k] for k in TYPES}


def build(original,replicas):
    """Publish relative names and fingerprints only. Never include frame or event contents."""
    require(replicas,"at least one isolated result directory")
    files={}
    groups={}
    for name,folder in replicas.items():
        require(re.fullmatch("[a-z0-9-]+",name)and folder.resolve()!=original.resolve(),
                "unidentified result set")
        keys=[]
        order=[]
        for path in sorted(folder.rglob("*.json")):
            key=safe(path.relative_to(folder).as_posix())
            require(not path.samefile(local_file(original,key)), "shared output file "+key)
            exact,a=inspect(original,key)
            again,b=inspect(folder,key)
            require(a==b,"different data "+key)
            if exact!=again:
                require(which(key)=="input","changed result bytes")
                order.append(key)
            keys.append(key)
            require(key not in files or files[key]==a,"prior digest changed")
            files[key]=a
        info=totals(keys)
        require(info["result"]>0,"no comparable results")
        groups[name]=dict(counts=info,records=keys,normalized=order)
    return dict(version=1,comparisons=groups,unique=totals(files),sha256=dict(sorted(files.items())))


def validate(doc):
    require(doc["version"]==1 and len(doc["comparisons"]),"missing repeats")
    union=set()
    for name,group in doc["comparisons"].items():
        require(re.fullmatch("[a-z0-9-]+",name),"invalid comparison name")
        keys=group["records"]
        require(len(keys)==len(set(keys)) and group["counts"]==totals(keys) and group["counts"]["result"]>0,
                "invalid repeat counts")
        inputs=group["normalized"]
        require(set(inputs)<=set(keys) and len(inputs)==len(set(inputs)) and
                all(which(k)=="input" for k in inputs),"only input inventories may be reordered")
        union.update(keys)
    require(set(doc["sha256"])==union and doc["unique"]==totals(union),"incorrect union")
    for path,stamp in doc["sha256"].items():
        require(safe(path)==path and path.endswith(".json") and re.fullmatch("[0-9a-f]{64}",stamp),
                "invalid repeat entry")
    return doc


def compare(root,doc,group):
    validate(doc)
    groups=doc["comparisons"]
    require(group is None or group in groups,"unknown comparison")
    selection=groups[group]["records"]if group else doc["sha256"]
    for name in selection:
        require(inspect(root,name)[1]==doc["sha256"][name],"changed output "+name)
    return totals(selection)


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--catalog",type=Path,default=DEFAULT)
    cli.add_argument("--out",type=Path,help="result directory to verify after producing local evidence")
    cli.add_argument("--group",help="limit comparison to one recorded run")
    args=cli.parse_args()
    doc=validate(parse(args.catalog.read_bytes()))
    if args.out:
        print("Verified result files",compare(args.out,doc,args.group))
        return
    require(not args.group,"--group requires --out")
    for name,v in doc["comparisons"].items():
        print(name,v["counts"],len(v["normalized"]),"reordered input inventories")
    print("Distinct recorded paths",doc["unique"])
    print("Only the ledger was checked. Pass --out to compare actual calculation outputs.")


if __name__=="__main__":
    main()

