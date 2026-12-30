"""Read TACDEC frames in order, without opening the tackle annotation file."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from zipfile import ZipFile

import cv2 as cv

from common import file_hash, load
from football import broadcast_wipe
from football.media import decode
from tac_clock import observed
import tac_source as source


def transitions(path, row, rate):
    reader = broadcast_wipe.DiagonalWipe()
    info = {"sampleWidth":1280, "sampleHeight":720}
    indexes = []
    length = 0
    for i, (t, frame) in enumerate(decode(path, info, rate, 0., row["duration"])):
        if abs(t-i/rate) > .000051:
            raise ValueError("unexpected decoder time")
        if reader.observe(frame,t):
            indexes.append(i)
        length += 1
    if length != observed(row["n"],rate):
        raise ValueError("wrong sample count")
    return indexes


def run(destination, year):
    cv.setNumThreads(1)
    start = perf_counter()
    index = load(source.INDEX)
    rows = [r for r in index["clips"] if r["year"] == year]
    if index["digest"] != source.PIN[source.VIDEOS] or len(rows) != {2021:92,2022:333}[year]:
        raise ValueError("wrong TACDEC source manifest")
    detector = file_hash(Path(broadcast_wipe.__file__))
    destination.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=destination) as tmp, ZipFile(source.VIDEOS) as archive:
        path = Path(tmp)/"input.mp4"
        for i,row in enumerate(rows):
            key = row["key"]
            target = destination/(key+".json")
            header = dict(clip=row, detector=detector)
            if target.exists():
                cached = load(target)
                if any(cached.get(k)!=v for k,v in header.items()):
                    raise ValueError("different video or detector")
                continue
            block = archive.read("videos/"+key+".mp4")
            if sha256(block).hexdigest() != row["digest"]:
                raise ValueError("unexpected source video")
            path.write_bytes(block)
            signals = {rate:transitions(path,row,rate) for rate in (6,10)}
            pending = Path(tmp)/"signals.json"
            pending.write_text(json.dumps(dict(**header,signals=signals)),encoding="utf8")
            pending.replace(target)
            if i % 10 == 0 or i == len(rows)-1:
                print(year,i+1,len(rows),round(perf_counter()-start,1),flush=True)
    if file_hash(Path(broadcast_wipe.__file__)) != detector:
        raise ValueError("detector changed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--year", required=True, type=int, choices=(2021,2022))
    args = parser.parse_args()
    run(args.directory,args.year)
