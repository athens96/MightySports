"""Check both pose archives. Run a time-ordered app cue against external skeletons."""
from __future__ import annotations

from collections import Counter
import csv
import hashlib
import json
import subprocess

import numpy as np

from common import HERE, BASEBALL, OUT, CACHE, guard, load, save
from diamond_pitch import table, companion, pitch_id

ENGINE = BASEBALL/"engine"
TAG = "diamond-poses"
SOURCE = OUT/TAG/"audit.json"
CACHE_RESULT = CACHE/TAG/"observations.json"
SPEEDS = (60, 30, 15, 10, 5)
ARMS = [("main", hz) for hz in SPEEDS] + [
    (k, 10) for k in ("mound", "tight", "wide", "confidence", "reverse", "still")]
WINDOW = 141


class Track:
    def __init__(self, keep):
        self.ticks = Counter()
        self.identifiers = []
        self.offsets = set()
        self.flags = set()
        self.normal = None
        self.window = Counter()
        self.frames = np.empty((WINDOW, 51), dtype="f8") if keep else None

    def record(self, time, norm, flags, joints):
        self.ticks[time] += 1
        self.flags.add(flags)
        if len(self.flags) != 1 or not 1 <= time <= 500:
            raise ValueError("discontinuous identity")
        normalized = norm is not None
        if self.normal is not None and self.normal != normalized:
            raise ValueError("mixed normalization")
        self.normal = normalized
        encoded = f"{time}:{norm}:" + ",".join(joints)
        self.identifiers.append(hashlib.sha256(encoded.encode("ascii")).digest())
        if not normalized:
            return
        self.offsets.add(time-norm)
        if len(self.offsets) != 1:
            raise ValueError("clock")
        if -20 <= norm <= 120:
            self.window[norm] += 1
            if self.frames is not None:
                self.frames[norm+20] = joints

    @property
    def unique(self):
        return len(self.window) == WINDOW and self.window.total() == WINDOW

    @property
    def smooth(self):
        return self.flags == {("1","1")}

    def signature(self):
        return hashlib.sha256(b"".join(sorted(self.identifiers))).hexdigest()


def load_file(part):
    grouped = {}
    with table(part).open(encoding="latin-1", newline="") as f:
        reader = csv.reader(f)
        header = next(reader)
        if header[1:52] != [f"V{k}" for k in range(1,52)]:
            raise ValueError("wrong joint columns")
        keys = ("pitcher","pitch_type","pitch_id","frame_num","normalised_frame",
                "no_missing_frames","smooth_CoM_flag")
        indexes = [header.index(k) for k in keys]
        for row in reader:
            player, kind, number, num, zero, flag1, flag2 = (row[i] for i in indexes)
            key = int(player), kind, int(number)
            if key not in grouped:
                grouped[key] = Track(part == 0)
            t = None if zero in ("","NA") else int(zero)
            grouped[key].record(int(num), t, (flag1,flag2), row[1:52])
    return grouped


def flags(index, part, links):
    selected = list(index.values())
    return dict(part=part+1, rows=sum(t.ticks.total() for t in selected), keys=len(selected),
                bodies=len({k[0] for k in index}), pairs=len({k[:2] for k in index}),
                join=len(set(index)&set(links)), excess=sum(t.ticks.total()-len(t.ticks) for t in selected),
                various=sum(t.ticks.total()!=len(t.ticks) for t in selected),
                noTime=sum(not t.normal for t in selected), smooth=sum(t.smooth for t in selected),
                complete=sum(len(t.window)==WINDOW for t in selected), unique=sum(t.unique for t in selected),
                good=sum(t.smooth and t.unique for t in selected))


def tilt(skeleton):
    if skeleton.ndim!=2 or skeleton.shape[1]!=51 or not len(skeleton):
        raise ValueError("COCO17")
    height = np.median((skeleton[:,34]+skeleton[:,37]-skeleton[:,16]-skeleton[:,19])/2)
    knee = skeleton[:,43]-skeleton[:,40]
    ankle = skeleton[:,49]-skeleton[:,46]
    avg = (knee+ankle)/2
    ix = np.argmax(np.abs(avg))
    if (height < 15 or abs(avg[ix]) < .30*height or knee[ix]*ankle[ix]<=0 or
            min(abs(knee[ix]),abs(ankle[ix])) < .12*height):
        return "?"
    return "R" if avg[ix] > 0 else "L"


def make_item(track, key, reference, seq, worker):
    if not track.unique or not np.all(np.isfinite(track.frames)):
        raise ValueError("non-unique or incomplete clip")
    worker.stdin.write(json.dumps(dict(id=seq, frames=track.frames.tolist()),separators=(",",":"),
                                  allow_nan=False)+"\n")
    worker.stdin.flush()
    result = json.loads(worker.stdout.readline())
    if result["id"] != seq or [(r["mode"], r["fps"]) for r in result["out"]] != ARMS:
        raise ValueError("cue order")
    for a in result["out"]:
        step = 60//a["fps"]
        if len(a["first"]) != step:
            raise ValueError("phase count")
        if a["mode"] == "main":
            a["side"] = [tilt(track.frames[j:57:step]) for j in range(step)]
    return dict(out=result["out"], hand=reference["p_throws"], pitcher=key[0],
                game=int(reference["game_pk"]), code=key[1], clean=track.smooth)


def signature():
    return guard(TAG, [HERE/k for k in ("diamond_pitch.py", "diamond_poses.py", "diamond_motion.mjs",
                         "DIAMOND_MOTION.md")] + list(ENGINE.glob("*.mjs")) +
                 [BASEBALL/"public"/k for k in ("pitcher-tail.mjs", "base-signal.mjs", "flight-limit.mjs",
                    "plate-window.mjs","observations.mjs","box-path.mjs","return-path.mjs","park-scene.mjs")])


def read():
    from common import file_hash
    audit = load(SOURCE)
    if audit["version"] != signature() or audit["hash"] != file_hash(CACHE_RESULT):
        raise ValueError("motion changed")
    return audit, load(CACHE_RESULT)


def main():
    from common import file_hash
    version = signature()
    companion_rows = {pitch_id(r):r for r in companion()}
    first = load_file(0)
    print("primary ready")
    second = load_file(1)
    shared=set(first)&set(second)
    collisions=dict(both=len(shared),
         sameRows=sum(first[k].ticks.total()==second[k].ticks.total() for k in shared),
         sameTrack=sum(first[k].signature()==second[k].signature() for k in shared))
    info=[flags(first,0,companion_rows),flags(second,1,companion_rows)]
    print(info, collisions)
    del second
    if len(first)!=1345 or set(first)-set(companion_rows):
        raise ValueError("unlinked primary motion")
    predictions=[]
    with subprocess.Popen(["node", HERE/"diamond_motion.mjs", ENGINE], text=True, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE) as proc:
        try:
            for key in sorted(first):
                track = first[key]
                if not track.unique:
                    continue
                item = make_item(track,key,companion_rows[key],len(predictions),proc)
                predictions.append(item)
                if len(predictions)%200==0:
                    print("replayed",len(predictions),flush=True)
        finally:
            proc.stdin.close()
        if proc.wait()!=0 or proc.stdout.read()!="":
            raise ValueError("cue worker failed")
    if len(predictions)!=info[0]["unique"] or sum(r["clean"] for r in predictions)!=info[0]["good"]:
        raise ValueError("missing sequence")
    save(CACHE_RESULT,predictions)
    save(SOURCE, dict(version=version,inventory=info,overlap=collisions,hash=file_hash(CACHE_RESULT)))
    print("done",len(predictions))


if __name__=="__main__":
    main()
