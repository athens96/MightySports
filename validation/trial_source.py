"""Unmodified SportsMOT training archive for a follow-up, separate replication."""
import configparser
from functools import lru_cache
import re

from common import RAW, OUT, load, file_hash
from mot import data, members

SOURCE=RAW/"sportsTrain"
FILE=SOURCE/"dataset/train.tar"
DIGEST="dc8edc8126bcb66611e768679f618a14880510944dc0e07959c00c0c14722341"


@lru_cache(maxsize=1)
def names():
    chosen=(SOURCE/"splits_txt/train.txt").read_text().split()
    football=(RAW/"sportsRoot/splits_txt/football.txt").read_text().split()
    keys=sorted(set(chosen)&set(football))
    validate={r[:-5] for r in members()["soccer"]}
    sources={r[:-5] for r in keys}
    if (len(chosen)!=45 or len(keys)!=15 or len(sources)!=4 or sources&validate
            or not all(re.fullmatch(r"v_[A-Za-z0-9_-]{11}_c\d{3}",key) for key in keys)):
        raise ValueError("invalid or shared source videos")
    return keys


def verify_file():
    record=load(OUT/"sportsTrain-inputs.json")["sportsTrain/dataset/train.tar"]
    if record["digest"]!=DIGEST or FILE.stat().st_size!=record["size"] or file_hash(FILE)!=DIGEST:
        raise ValueError("wrong SportsMOT archive")


def length(archive, seq):
    cfg=configparser.ConfigParser(interpolation=None)
    cfg.read_string(data(archive,f"train/{seq}/seqinfo.ini",1024).decode())
    q=cfg["Sequence"]
    expected=(seq,"img1","25","1280","720",".jpg")
    if tuple(q[k] for k in ("name","imDir","frameRate","imWidth","imHeight","imExt"))!=expected:
        raise ValueError("source metadata changed")
    return int(q["seqLength"])

