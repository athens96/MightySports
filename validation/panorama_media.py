"""Pin SoccerTrack v2 challenge clips and the non-overlapping BAS time base."""
from __future__ import annotations

from collections import Counter
import json
import subprocess

import duckdb
import numpy as np

from common import RAW, OUT, HERE, file_hash, guard, load, save
from fetch import is_valid


MOT = RAW / "pitchwide"
BAS = RAW / "panorama"
GAMES = ("117092", "117093", "118575", "118576", "118577", "118578", "128057", "128058", "132831", "132877")
SPLITS = {"train": (1, 3, 4, 5, 6, 8), "validation": (2, 10), "test": (7, 9)}
TAG = "panorama-reference-v2"
EXTERNAL = ("117092", "118575")


def revision():
    return guard(TAG, [HERE / f for f in ("PANORAMA.md", "panorama_media.py", "panorama_items.json")])


def verify(tag, count):
    manifest = load(OUT / (tag + "-inputs.json"))
    if len(manifest) != count:
        raise ValueError("unexpected input count")
    for name, entry in manifest.items():
        if not name.startswith(tag + "/") or not is_valid(RAW/name, entry["size"], entry["digest"]):
            raise ValueError("unexpected source " + name)
    return manifest


def media():
    # Used by video analysis. No annotations, frame-level metadata or labels are read here.
    book = load(HERE / "panorama_items.json")["videos"]
    with duckdb.connect(config={"threads":1}) as db:
        groups = db.from_parquet(str(MOT / "videos/index.parquet")).order("sequence").fetchall()
    records = {}
    if len(book) != len(groups) or len(book) != 10:
        raise ValueError("missing clips")
    for i, (key, file, n, header, fps, w, h, codec, exact, size, sha) in enumerate(groups, 1):
        pinned = book[key + ".mp4"]
        if (key != GAMES[i-1] or file != "videos/" + key + ".mp4" or pinned["size"] != size
                or pinned["digest"] != sha or header != n or not exact or codec != "h264" or fps != 25):
            raise ValueError("distribution differs")
        split, = [s for s, ids in SPLITS.items() if i in ids]
        records[key] = dict(seq=key, n=n, fps=fps, width=w, height=h, split=split, match=i, digest=sha, size=size)
    return records


def filename(key):
    if key not in GAMES:
        raise ValueError("unknown clip")
    return MOT / "videos" / (key + ".mp4")


def timing(meta):
    path = filename(meta["seq"])
    if path.stat().st_size != meta["size"] or file_hash(path) != meta["digest"]:
        raise ValueError("video reference SHA-256 mismatch")
    report = json.loads(subprocess.check_output([
        "ffprobe", "-loglevel", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "v:0",
        "-show_entries", "packet=pts_time:stream=start_time,duration:format=start_time",
        "-of", "json", str(path)], timeout=30))
    micros = lambda x: round(float(x) * 1_000_000)
    stream, = report["streams"]
    start = micros(stream["start_time"])
    initial = micros(report["format"]["start_time"])
    signals = sorted(micros(p["pts_time"]) for p in report["packets"])
    if (not np.array_equal(signals, start + np.arange(meta["n"]) * 40_000)
            or start < initial or micros(stream["duration"]) != meta["n"] * 40_000):
        raise ValueError("nonuniform clip time base")
    return dict(video=start, media=initial, offset=start-initial)


def table(meta):
    key = meta["seq"]
    with duckdb.connect(config={"threads":1}) as db:
        db.from_parquet(str(MOT / "annotations/boxes.parquet")).create_view("boxes")
        db.from_parquet(str(MOT / "sequences.parquet")).create_view("sequences")
        db.from_parquet(str(MOT / "splits.parquet")).create_view("splits")
        meta_rows = db.sql("""
          select s.sequence, s.num_frames, s.fps, s.width, s.height, t.split, s.has_gt, s.annotation_fps,
          t.start_frame, t.end_frame, t.renumber, t.official from sequences s join splits t using(sequence)
          where s.sequence=?""", params=[key]).fetchall()
        expected = (key, meta["n"], 25., meta["width"], meta["height"], meta["split"], True, 25., 0, meta["n"], False, True)
        if meta_rows != [expected]:
            raise ValueError("wrong official split")
        q = db.sql("""
          select frame, track_id, x, y, w, h, "timestamp",
          (state='visible' and not "ignore" and class_name='player' and category='person') ok
          from boxes where sequence=? order by frame, track_id
          """,params=[key]).fetchnumpy()
    n = meta["n"]
    xywh = np.stack([q[k] for k in ("x", "y", "w", "h")],axis=1)
    if (not q["ok"].all() or not np.array_equal(q["frame"], np.repeat(np.arange(n), 22))
            or not np.array_equal(q["track_id"], np.tile(np.arange(1,23), n))
            or not np.allclose(q["timestamp"], q["frame"]/25, rtol=0, atol=1e-8)
            or not np.isfinite(xywh).all() or np.any(xywh[:, :2] < 0) or np.any(xywh[:, 2:] <= 0)
            or np.any(xywh[:, :2]+xywh[:, 2:] > [meta["width"], meta["height"]])):
        raise ValueError("unexpected reference boxes")
    if key in EXTERNAL:
        direct = np.loadtxt(BAS/"mot"/(key+".txt"), delimiter=",")
        direct = direct[np.lexsort((direct[:, 1], direct[:, 0]))]
        if (direct.shape != (22*n,10) or not np.array_equal(direct[:,0], q["frame"])
                or not np.array_equal(direct[:,1], q["track_id"]) or not np.all(direct[:,6:] == -1)
                or not np.allclose(direct[:,2:6],xywh,atol=1e-7,rtol=0)):
            raise ValueError("different MOT text and table")
    return xywh.reshape((n,22,4))


def main():
    revision_id = revision()
    sources = verify("pitchwide", 15)
    verify("panorama", 15)
    n = 0
    for k, meta in media().items():
        timing(meta)
        labels = table(meta)
        filename = f"pitchwide/videos/{k}.mp4"
        if sources[filename]["digest"] != meta["digest"]:
            raise ValueError("different clip")
        n += len(labels)
        print(k, meta["split"], meta["n"], meta["width"], meta["height"], flush=True)
    if n * 22 != 1_316_524:
        raise ValueError("incomplete MOT reference")
    if revision() != revision_id:
        raise ValueError("audit changed")


if __name__ == "__main__":
    main()

