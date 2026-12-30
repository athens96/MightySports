"""Shared I/O for the validation runs. Input data and labels stay on disk."""
from __future__ import annotations
import hashlib
import json
import os
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
STUDIO=HERE.parent
ROOT=Path(os.environ.get('LAB',Path.cwd()/'validation-work')).resolve()
RAW=ROOT/'raw'
OUT=ROOT/'out'
CACHE=ROOT/'cache'
for d in (OUT,CACHE):
    d.mkdir(parents=True,exist_ok=True)
sys.path.insert(0,str(STUDIO))
from paths import SOCCER, BASEBALL
sys.path.extend([str(SOCCER/'src'),str(SOCCER/'tools')])

def file_hash(path):
    with path.open('rb')as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()

def load(path):
    return json.loads(path.read_bytes())
def save(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_suffix(path.suffix+'.partial')
    tmp.write_text(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':'))+'\n')
    tmp.replace(path)

def ratio(a,b):return round(a/b,7) if b else None
def rates(hits,calls,refs):
    if not 0<=hits<=min(calls,refs):raise ValueError((hits,calls,refs))
    return dict(tp=hits,pred=calls,ref=refs,fp=calls-hits,fn=refs-hits,
        precision=ratio(hits,calls),recall=ratio(hits,refs),f1=ratio(2*hits,calls+refs))
def summarize(entries):
    hits = calls = labels = 0
    for row in entries:
        hits += row["tp"]
        calls += row["pred"]
        labels += row["ref"]
    return rates(hits, calls, labels)
def sources(paths):
    return {str(p.relative_to(STUDIO) if p.is_relative_to(STUDIO) else p.name):file_hash(p)for p in sorted(paths)}
def guard(tag, paths):
    f=OUT/(tag+"-implementation.json")
    now=sources(paths)
    if f.exists() and load(f)!=now:raise RuntimeError(f'{tag} code or model changed. Start a clean run.')
    if not f.exists():save(f,now)
    return hashlib.sha256(f.read_bytes()).hexdigest()

