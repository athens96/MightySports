"""Real tactics.mjs on the anonymous SoccerCPD sensor and summary positions."""
from __future__ import annotations
from contextlib import contextmanager
import json
import math
import subprocess
import time
import numpy as np

from common import HERE, SOCCER, OUT, CACHE, guard, load, save, file_hash
from role_source import Run, require, sample, tables, SAMPLE, SOURCES

TAG = "formation-role"
WINDOWS = (1, 3)
CHOICES = {"433", "442", "4231", "352", "343", "532", "4141", "235", "3223", "424", "325", "3241"}


def revision():
    files = [HERE / name for name in ("role_source.py", "role_frame.py", "role_frame.mjs", "ROLES.md")]
    return guard(TAG, files + list((SOCCER / "web").glob("*.mjs")))


def reconcile(row, result, slots):
    inside = [(i, x, y) for i, x, y in row[1] if 0 <= x <= 105 and 0 <= y <= 68]
    ids = sorted(i for i, *_ in inside)
    require(len(ids) == len(set(ids)) and ids == sorted(result["ids"]), "different players")
    ok = len(ids) == 10
    for key, k, floor in (("width", 2, 15), ("depth", 1, 12)):
        axis = [v[k] for v in inside]
        if len(axis) >= 2:
            distance = max(axis) - min(axis)
            require(math.isclose(result[key], distance, abs_tol=1e-9), "wrong dimensions")
            ok &= distance >= floor
        else:
            require(result[key] is None, "empty span")
    for key in ("known", "unknown"):
        ranked = result[key]
        require(bool(ranked) == ok, "support changed")
        if not ok:
            continue
        require(len(set(ranked["top"])) == 3 and set(ranked["top"]) <= CHOICES, "not three candidates")
        if key == "known":
            met = ranked["accepted"]
            require(ranked["weak"] == (not met) and set(met) <= CHOICES and
                    len(set(met)) == len(met) and ranked["top"][:len(met)] == met[:3], "plan order")
            if slots:
                require(set(ranked["assignments"]) == CHOICES and all(
                    sorted(team) == ids for team in ranked["assignments"].values()), "incomplete slot matching")


@contextmanager
def engine():
    cmd = ["node", str(HERE / "role_frame.mjs"), str(SOCCER / "web")]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf8") as child:
        def inspect(key, rows, slots=False):
            body = dict(id=key, rows=rows, slots=slots)
            child.stdin.write(json.dumps(body, separators=(",", ":"), allow_nan=False) + "\n")
            child.stdin.flush()
            parsed = json.loads(child.stdout.readline())
            require(parsed["id"] == key and set(parsed["codes"]) == CHOICES and
                    len(parsed["values"]) == len(rows), "out of order results")
            for row, value in zip(rows, parsed["values"], strict=True):
                reconcile(row, value, slots)
            return parsed["values"]
        try:
            yield inspect
        finally:
            child.stdin.close()
            if child.wait(timeout=90):
                raise RuntimeError("role observer exited with an error")


def frame(points, ids, tick):
    return [tick / 10, [[i, float(x), float(y)] for i, (x, y) in zip(ids, points, strict=True)
                        if math.isfinite(x) and math.isfinite(y)]]


def mean(run: Run, end, window):
    require(0 < end <= run.n and end % 600 == 0 and window in WINDOWS, "minute cutoff")
    clip = run.points[max(0, end - window * 600):end]
    good = np.all((clip >= 0) & (clip <= [105, 68]), axis=(1, 2))
    valid = clip[good]
    if len(valid) < 300 * window:
        return [end / 10, []], len(valid)
    average = (valid - valid.mean(axis=1, keepdims=True)).mean(axis=0) + [52.5, 34]
    return frame(average, run.shirts, run.start + end), len(valid)


def raw_path(half, minute):
    return CACHE / TAG / f"{half}-{minute:02}.json"


def run():
    t0 = time.monotonic()
    code = revision()
    count = 0
    with engine() as inspect:
        for run in sample():
            for end in range(600, run.n+1, 600):
                minute = (end + run.start) // 600 - 1
                key = f"{run.half}-{minute:02}"
                dest = raw_path(run.half, minute)
                signature = dict(sha=code, key=key, match=SAMPLE)
                if dest.exists():
                    cache = load(dest)
                    require(cache["signature"] == signature and len(cache["frames"]) == 600, "stale raw cache")
                else:
                    requests = [frame(run.points[i], run.shirts, run.start+i+1) for i in range(end-600, end)]
                    frames = inspect(key, requests)
                    windows = [mean(run, end, w) for w in WINDOWS]
                    readings = inspect(key+"-mean", [r for r, n in windows], slots=True)
                    average = {str(w): dict(support=entry[1], reading=view)
                               for w, entry, view in zip(WINDOWS, windows, readings, strict=True)}
                    cache = dict(signature=signature, frames=frames, average=average)
                    save(dest, cache)
                count += 1
                if count % 5 == 0 or count == 94:
                    print("sensor minutes", count, round(time.monotonic()-t0, 2), flush=True)
        require(count == 94, "unobserved minutes")
        # The label table never leaves Python. Only anonymous IDs and points go to the ranker.
        _, periods = tables()
        rows = [[1.0, [[i, *xy] for i, xy in sorted(q.points.items())]] for q in periods]
        readings = inspect("summaries", rows, slots=True)
        save(CACHE / TAG / "summary.json", dict(sha=code, observations=[
            dict(key=q.key, reading=r) for q, r in zip(periods, readings, strict=True)]))
    print("summary periods", len(periods), round(time.monotonic()-t0, 2))


if __name__ == "__main__":
    run()

