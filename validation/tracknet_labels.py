"""Read TrackNet labels separately. Boundaries, visibility and events are distinct."""
from __future__ import annotations

from collections import Counter
import csv
from dataclasses import dataclass
import io
from itertools import groupby
import zipfile

import numpy as np

from common import HERE, OUT, guard, save
from matchers import assign
from tracknet_source import ARCHIVE, directory, inventory

TAG = "tracknet-labels"
HEADER = ["file name", "visibility", "x-coordinate", "y-coordinate", "status"]
KINDS = {"1": "H", "2": "B"}


@dataclass(frozen=True)
class Mark:
    vc: int
    xy: tuple[int, int] | None
    code: str


@dataclass(frozen=True)
class Interval:
    start: int
    end: int
    kind: str

    def distance(self, t):
        return max(self.start-t, t-self.end, 0)


def parse(text, n):
    rows = csv.reader(io.StringIO(text))
    if next(rows) != HEADER:
        raise ValueError("TrackNet header")
    out = []
    for j, (name, vc, x, y, status) in enumerate(rows):
        if name != f"{j:04d}.jpg" or vc not in {"0", "1", "2", "3"} or status not in {"", "0", "1", "2", "4"}:
            raise ValueError("TrackNet row")
        if ((not status and vc != "0") or bool(x) != bool(y) or bool(x) != (vc != "0")):
            raise ValueError("TrackNet visibility")
        xy = (int(x), int(y)) if x else None
        if xy and not (0 <= xy[0] <= 1280 and 0 <= xy[1] <= 720):
            raise ValueError("TrackNet coordinates")
        out.append(Mark(int(vc), xy, status))
    if len(out) != n:
        raise ValueError("TrackNet length")
    return out


def events(marks):
    out = []
    for k, rows in groupby(enumerate(marks), key=lambda x: x[1].code):
        if k in KINDS:
            times = [i for i, _ in rows]
            out.append(Interval(times[0], times[-1], KINDS[k]))
    return out


def match(times, refs, radius=6):
    """Map reference indices to call indices. Times count original frames."""
    costs = [[ref.distance(t) for ref in refs] for t in times]
    a = np.asarray(costs, float)
    if not np.isfinite(a).all() or radius < 0:
        raise ValueError("invalid event time")
    return {j: i for i, j in assign(np.where(a <= radius, a, np.inf))}


def read(z, row):
    raw = z.read(directory(row["game"], row["clip"]) + "Label.csv")
    return parse(raw.decode("utf-8-sig"), row["n"])


def stats(marks):
    records = events(marks)
    return dict(frames=len(marks), visible=sum(m.vc in (1, 2) for m in marks),
                outside=sum(m.vc == 0 for m in marks), hidden=sum(m.vc == 3 for m in marks),
                clear=sum(m.vc == 1 for m in marks), faint=sum(m.vc == 2 for m in marks),
                hit=sum(e.kind == "H" for e in records), bounce=sum(e.kind == "B" for e in records),
                outsideHits=sum(m.code == "1" and m.vc == 0 for m in marks),
                outsideBounces=sum(m.code == "2" and m.vc == 0 for m in marks),
                unsupported=sum(m.code == "4" for m in marks),
                hitFrames=sum(m.code == "1" for m in marks), bounceFrames=sum(m.code == "2" for m in marks))


def revision():
    return guard(TAG, [HERE / f for f in ("tracknet_source.py", "tracknet_labels.py", "matchers.py",
                                           "TRACKNET_INPUT.md")])


def run():
    table = inventory()
    data, totals = {}, Counter()
    with zipfile.ZipFile(ARCHIVE) as z:
        for key, row in table.items():
            data[key] = stats(read(z, row))
            totals.update(data[key])
    assert totals == dict(frames=19835, visible=19024, clear=17632, faint=1392, outside=729, hidden=82,
                          hit=520, bounce=527, outsideHits=6, outsideBounces=2,
                          unsupported=1, hitFrames=548, bounceFrames=535)
    save(OUT / TAG / "summary.json", dict(totals=totals, clips=data, impl=revision()))
    print(dict(totals))


if __name__ == "__main__":
    run()
