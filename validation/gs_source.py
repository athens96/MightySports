"""Bounded reads of SoccerNet-GSR release v1.3. Never extract or execute archive contents."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
import re
from zipfile import ZipFile

import cv2 as cv
import numpy as np

from common import RAW, OUT, file_hash, load

ROOT = RAW/"gamestate"
REPO = "SoccerNet/SN-GSR-2025"
REV = "ce84ee7d9acb2f9fe999ceed2b38e303ffa5efb9"
SPLITS = {"train": 57, "valid":58, "test":49}
TEST = "test"
N = 750
FPS = 25
W, H = 1280, 720


def ids(split):
    filename = "gamestate/" + split + ".zip"
    record = load(OUT/"gamestate-inputs.json")[filename]
    addr = f"https://huggingface.co/datasets/{REPO}/resolve/{REV}/{split}.zip"
    if split not in SPLITS or record["url"] != addr or not re.fullmatch("[0-9a-f]{64}", record["digest"]):
        raise ValueError("wrong snapshot")
    return record


def bounded(z, key, bound):
    member = z.getinfo(key)
    if (key.startswith("/") or ".." in key or member.is_dir() or not 0 < member.file_size <= bound
            or member.flag_bits & 1 or member.filename != key):
        raise ValueError("invalid archive member "+key)
    with z.open(member) as f:
        value = f.read(bound + 1)
    if len(value) != member.file_size:
        raise ValueError("short read")
    return value


def split_names(z):
    index = json.loads(bounded(z,"sequences_info.json",100_000))
    if index["version"] != "1.3":
        raise ValueError("unexpected revision")
    result = {}
    for name, n in [*SPLITS.items(), ("challenge", 36)]:
        data = index["validation" if name=="valid" else name]
        if len(data)!=n or any(d["n_frames"]!=N or not re.fullmatch(r"SNGS-[0-9]{3}",d["name"]) for d in data):
            raise ValueError("different official partition")
        result[name] = sorted(d["name"] for d in data)
    if {v for clips in result.values() for v in clips}!={f"SNGS-{i:03d}"for i in range(1,201)}:
        raise ValueError("missing or overlapping sequences")
    return result


def frame_name(k, i):
    return f"{k}/img1/{1+i:06d}.jpg"


@contextmanager
def open_split(split, verify=True):
    rec = ids(split)
    path = ROOT/(split+".zip")
    if rec["size"] != path.stat().st_size or verify and rec["digest"] != file_hash(path):
        raise ValueError("unexpected archive")
    with ZipFile(path) as archive:
        names = split_names(archive)[split]
        expected = {"sequences_info.json"}
        for key in names:
            expected.add(key+"/Labels-GameState.json")
            expected.update(frame_name(key,i) for i in range(N))
        files = [q.filename for q in archive.infolist() if not q.is_dir()]
        if len(files)!=len(expected) or set(files)!=expected:
            raise ValueError("incorrect clip files")
        yield archive, names, rec["digest"]


def encoded(z,key,i):
    if not (0<=i<N):
        raise ValueError("frame index")
    return bounded(z,frame_name(key,i),4*1024*1024)


def read_inputs(z,key,i):
    data = encoded(z,key,i)
    image = cv.imdecode(np.frombuffer(data,dtype=np.uint8),cv.IMREAD_COLOR)
    if image is None or image.shape!=(1080,1920,3):
        raise ValueError(("unexpected image",key,i,None if image is None else image.shape))
    scaled = cv.resize(image,(W,H),interpolation=cv.INTER_CUBIC)
    return scaled, hashlib.sha256(data).hexdigest()


def ticks(hz):
    if hz not in (6,10):
        raise ValueError("unsupported rate")
    return [(i*FPS//hz,round(i/hz,4)) for i in range(N*hz//FPS)]


def keyfile(z,key):
    return json.loads(bounded(z, key+"/Labels-GameState.json",80*1024*1024))

