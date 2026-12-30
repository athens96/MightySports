"""Re-fetch the published bundle and extract only the three pinned CSVs."""
from __future__ import annotations

from pathlib import Path
import tempfile
import zipfile

from common import OUT, RAW, file_hash, save
from diamond_pitch import FILES
from fetch import request

ORIGIN = "https://www.dropbox.com/sh/gxxxnqu9c1v0d6w/AAA8Ilsel7YB3_uYn03_k7Vba?dl=1"


def exact(records):
    expected = {"pitchmotion/"+p for p in FILES}
    if set(records) != expected:
        raise ValueError("unexpected PitcherMotion members")
    for key, r in records.items():
        if (r.get("url") != ORIGIN or r.get("member") != key.split("/")[1]
                or r["digest"]!=r["sha256"] or not 0 < r["size"] < 600_000_000):
            raise ValueError("invalid selection")


def matches(path, record):
    return (path.is_file() and not path.is_symlink() and path.stat().st_size == record["size"]
            and file_hash(path)==record["sha256"])


def copy_members(archive, files, root):
    exact(files)
    with zipfile.ZipFile(archive) as z:
        names = z.namelist()
        for key, record in files.items():
            name = record["member"]
            if names.count(name)!=1 or z.getinfo(name).file_size!=record["size"]:
                raise ValueError("bundle has changed")
            to = root/key
            if matches(to, record):
                continue
            if to.is_symlink() or not to.resolve().is_relative_to(root.resolve()):
                raise ValueError("unsafe destination")
            to.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=to.parent) as scratch:
                temp = Path(scratch)/name
                with z.open(name) as src, temp.open("xb") as dst:
                    while piece:=src.read(2**20):
                        dst.write(piece)
                        if dst.tell()>record["size"]:
                            raise ValueError("excess payload")
                if not matches(temp, record):
                    raise ValueError("PitcherMotion member hash changed")
                temp.replace(to)


def restore(records):
    exact(records)
    RAW.mkdir(parents=True,exist_ok=True)
    if not all(matches(RAW/k, r) for k,r in records.items()):
        with tempfile.TemporaryFile(dir=RAW) as f:
            with request(ORIGIN, 120) as r:
                if r.status!=200 or r.headers.get_content_type() not in ("application/zip","application/octet-stream"):
                    raise ValueError("expected public PitcherMotion archive")
                while part:=r.read(2**20):
                    f.write(part)
                    if f.tell() > 1_300_000_000:
                        raise ValueError("archive too large")
            f.seek(0)
            copy_members(f, records, RAW)
    save(OUT/"pitchmotion-inputs.json",
         {p:{k:r[k] for k in ("size","digest","url","member")} for p,r in records.items()})
    print("verified pitchmotion",len(records))
