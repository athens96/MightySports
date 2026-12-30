"""Inventory and input geometry. No Label.csv rows are read during replays."""
from __future__ import annotations

from collections import Counter
import hashlib
import json
import zipfile

import numpy as np

from common import OUT, RAW, file_hash, load

ARCHIVE = RAW / "tracknet/v2.zip"
SOURCES = {
    "tracknet": "fceb0a79de172a8b0ffd2f7c60caf9d706a65eb09b873bdb793413d92435abb1",
    "ace-rallies": "57776329421345eb6ad640857f9935d11ff5999336c7798ec0dfb7cbb14f2930",
    "ace-shots": "072547e2988082fb5d7afb169c06b8d72c8cad723262105f1fdf3ef52fa34ec3",
    "ace-serves": "51080347b9e7a29cf20002541cf90b89d851fa59f1288bd41f8b39a8a5572fa5",
}
MANUAL = {
    (7, 7): [[95, 579], [321, 130], [931, 130], [1149, 576]],
    (10, 11): [[228, 570], [411, 163], [854, 164], [1059, 570]],
}
COUNTS = (13, 8, 9, 7, 15, 4, 9, 9, 9, 12)
NAMES = [(g, c) for g, n in enumerate(COUNTS, 1) for c in range(1, n+1)]
RATES = {"auto": 30, "default": 15, "sparse": 5, "bare": 30, "detail": 30}


def canonical(x):
    data = json.dumps(x, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    return hashlib.sha256(data).hexdigest()


def check(tag):
    src = load(OUT / (tag + "-inputs.json"))
    if not src or canonical(src) != SOURCES[tag]:
        raise ValueError("changed inventory " + tag)
    for key, row in src.items():
        p = RAW / key
        n = row["size"]
        h = row["digest"]
        if p.stat().st_size != n:
            raise ValueError(key)
        found = (file_hash(p) if len(h) == 64
                 else hashlib.sha1(f"blob {n}\0".encode() + p.read_bytes()).hexdigest())
        if found != h:
            raise ValueError("source bytes " + key)


def ace(i, key, tag="rallies"):
    prefix = "rally" if tag == "rallies" else "trajectory"
    base = RAW / f"ace-{tag}/data/{prefix}_{i:04}"
    if key == "info":
        return {k: int(v) for k, v in load(base / "info.json").items()}
    return np.load(base / f"{key}.npy", allow_pickle=False)


def project(matrix, xy):
    xyz = np.array([matrix @ [x, y, 0, 1] for x, y in xy], float)
    if xyz.shape != (len(xy), 3) or not (np.isfinite(xyz).all() and np.all(xyz[:, 2] > 0)):
        raise ValueError("invalid projection")
    return xyz[:, :2] / xyz[:, 2:3]


def calibration(i):
    k = ace(i, "Mint")
    e = ace(i, "Mext")
    if k.shape != (3, 4) or e.shape != (4, 4):
        raise ValueError("ACE matrix dimensions")
    x, y = 11.885, 5.485
    corners = project(k @ e, [(x, -y), (-x, -y), (-x, y), (x, y)])
    if (np.min(corners) < 0 or np.any(corners > [1280, 720])
            or not (corners[0, 0] < corners[1, 0] < corners[2, 0] < corners[3, 0]
                    and min(corners[[0, 3], 1]) > max(corners[[1, 2], 1]))):
        raise ValueError("court orientation")
    return corners.round(6).tolist()


def identifier(game, clip):
    return f"{game:02}-{clip:02}"


def directory(game, clip):
    return f"Dataset/game{game}/Clip{clip}/"


def inventory(verify=True):
    if verify:
        check("tracknet")
        check("ace-rallies")
    idx = {}
    for i in range(93):
        m = ace(i, "info")
        idx[m["game"], m["clip"]] = i
    if set(idx) != set(NAMES) - set(MANUAL):
        raise ValueError("ACE association")
    with zipfile.ZipFile(ARCHIVE) as z:
        files = z.namelist()
    counts = Counter(p.rsplit("/", 1)[0] + "/" for p in files if p.endswith(".jpg"))
    expected = {"Dataset/Readme.docx"}
    manifest = {}
    for g, c in NAMES:
        src = directory(g, c)
        n = counts[src]
        key = identifier(g, c)
        if n <= 0:
            raise ValueError("empty clip " + key)
        expected.add(src + "Label.csv")
        expected.update(src + f"{t:04}.jpg" for t in range(n))
        i = idx.get((g, c))
        pts = MANUAL[g, c] if i is None else calibration(i)
        manifest[key] = dict(game=g, clip=c, n=n, ace=i, corners=pts)
    if len(expected) != len(files) or expected != set(files) or sum(counts.values()) != 19835:
        raise ValueError("tracknet archive layout")
    return manifest

