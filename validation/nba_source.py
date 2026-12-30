"""Link SportVU archives to the public possession windows using the study's game and UTC IDs.

Only window identifiers and offensive line-up (CSV header) are read. Event columns are not loaded.
No archive member is executed, extracted to a path, or used as a destination file name.
"""
from __future__ import annotations

import argparse
import csv
import collections
import re
import subprocess
import time
from zipfile import ZipFile
from pathlib import Path

import ijson

from common import CACHE,OUT,RAW,file_hash,load,save
from fetch import is_valid

SRC=RAW/"sportvu"
TARGET=CACHE/"nba-windows"
LABELS=RAW/"cutLabels.txt"
MOD=100_000_000


def windows():
    result=collections.defaultdict(list)
    with ZipFile(LABELS)as z:
        for name in z.namelist():
            m=re.fullmatch(r"(00215\d{5})_(\d{1,8})-(\d{1,8})\.csv",name)
            if not m:
                raise ValueError(name)
            key,a,b=m.groups()
            with z.open(name)as f:
                fields=next(csv.reader([f.readline(400).decode("ascii")]))
            if fields[-2:]!=["EVENT","BALL_HANDLER"] or len(fields)!=8:
                raise ValueError(fields)
            ids=[int(float(q))for q in fields[1:6]]
            if len(set(ids))!=5 or not 0<int(b)-int(a)<=30000:
                raise ValueError("invalid possession")
            result[key].append(dict(name=name[:-4],key=key,a=int(a),b=int(b),offense=ids))
    if len(result)!=345 or sum(map(len,result.values()))!=462:
        raise ValueError("incomplete annotations")
    return result


def members():
    result,skipped={},{}
    manifest=load(OUT/"sportvu-inputs.json")
    for name,entry in sorted(manifest.items()):
        file=RAW/name
        if not file.is_file():
            skipped[name]="pending"
            continue
        if not is_valid(file,entry["size"],entry["digest"]):
            raise ValueError("checksum mismatch "+name)
        try:
            contents=subprocess.check_output(["bsdtar","-tf",str(file)],timeout=15,stderr=subprocess.DEVNULL).decode().strip()
        except (subprocess.SubprocessError, UnicodeError):
            skipped[name]="unreadable archive"
            continue
        match=re.fullmatch(r"(00215\d{5})\.json",contents)
        if not match or entry["size"]<100_000:
            skipped[name]=(contents[:60] if contents else "no game")+" (empty or atypical)"
            continue
        key=match[1]
        if key in result:
            raise ValueError((key,result[key],name))
        result[key]=name
    return result,skipped


def batches(archive):
    # Use a streaming JSON reader. A single game can be over 100 MB decompressed.
    with subprocess.Popen(["bsdtar","-xOf",str(archive)],stdout=subprocess.PIPE)as proc:
        try:
            for group in ijson.items(proc.stdout,"events.item",use_float=True):
                yield group.get("moments") or []
            if proc.wait()!=0:
                raise ValueError("archive CRC failure")
        finally:
            proc.stdout.close()


def collect(name,sections):
    wanted={q["name"]:{}for q in sections}
    conflicts=collections.Counter()
    repeated=collections.Counter()
    for batch in batches(RAW/name):
        if not batch:
            continue
        for moment in batch:
            stamp=moment[1]%MOD
            for q in sections:
                if q["a"]-2000<=stamp<=q["b"]+2000:
                    store=wanted[q["name"]]
                    if stamp in store:
                        repeated[q["name"]]+=1
                        if store[stamp][-1]!=moment[-1]:
                            conflicts[q["name"]]+=1
                        continue
                    store[stamp]=moment
    records=[]
    for q in sections:
        items=wanted[q["name"]]
        n=sum(q["a"]<=ts<=q["b"] for ts in items)
        records.append(dict(q,duplicates=repeated[q["name"]],conflicts=conflicts[q["name"]],
                            original=n,moments=[items[ts]for ts in sorted(items)]))
    return records


def main(items):
    wanted=windows()
    mapping,skipped=members()
    missing=sorted(set(wanted)-set(mapping))
    print("games",len(mapping),"in study",len(wanted),"pending or missing",len(missing),"empty or invalid",len(skipped),flush=True)
    save(OUT/"nba-index.json",dict(games=mapping,excluded=skipped,missing=missing))
    failed=[]
    seen,total,absent=0,0,0
    start=time.monotonic()
    for key in items or sorted(wanted.keys()&mapping.keys()):
        name=mapping[key]
        out=TARGET/(key+".json")
        if not out.exists():
            try:
                result=collect(name,wanted[key])
                save(out,dict(key=key,source=name,reader=file_hash(Path(__file__)),windows=result))
            except Exception as err:
                failed.append((key,str(err)[:180]))
                print("ERROR",key,repr(err)[:170],flush=True)
                if len(failed)>=3 and seen==0:
                    break
                continue
        entry=load(out)
        if entry["source"]!=name or entry["reader"]!=file_hash(Path(__file__)):
            raise ValueError("incompatible extraction")
        for w in entry["windows"]:
            total+=1
            if w["original"]==0:
                print("NO MOMENTS",w["name"])
                absent+=1
        seen+=1
        if seen%10==0 or seen<4:
            print("through",key,seen,total,"empty",absent,round(time.monotonic()-start,2),flush=True)
    print("finished",seen,total,absent,failed[:6],flush=True)
    if failed:
        raise SystemExit(1)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("keys",nargs="*")
    main(parser.parse_args().keys)

