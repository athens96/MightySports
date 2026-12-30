"""Apply the frozen 2025 Paris recipe to a different event source at 30 Hz."""
from __future__ import annotations

import argparse
import hashlib
import zipfile

import numpy as np

from common import HERE, OUT, guard, load, save
import tennis_contact as recipe
import tennis_events
import tennis_motion as model
import tracknet_labels as labels
import tracknet_replay as replay
from tracknet_source import ARCHIVE, canonical, inventory

TAG = "tracknet-arcs"
INPUTS = ("reference", "auto", "bare", "detail")
THRESHOLDS = {"uniform": .30, "camera": .20}


def version():
    return guard(TAG, [HERE / f for f in ("tracknet_arcs.py", "tracknet_source.py", "tracknet_replay.py",
                                           "tracknet_labels.py", "tennis_motion.py", "tennis_contact.py",
                                           "tennis_events.py", "TRACKNET_INPUT.md", "CONTACT_VERSION.md")])


def fit_frozen():
    record = load(OUT / recipe.TAG / "evaluation.json")
    if record["version"] != recipe.stamp() or record["inputs"] != recipe.check_data():
        raise ValueError("training split changed")
    x, y = model.prepare(tennis_events.by_time("train"))
    train = dict(rows=len(x), variables=x.shape[1], classes=np.bincount(y).tolist(),
                 digest=hashlib.sha256(x.tobytes()+y.tobytes()).hexdigest())
    if train != record["train"] or train["digest"] != "8e15070ca473151d041ece915478b9d8fabe93a3010edb8273ff8f05af8e8996":
        raise ValueError("Paris features differ")
    return model.fit(x, y), train


def provider(marks):
    return [None if m.vc not in (1, 2) else [1.5*c for c in m.xy] for m in marks]


def detected(doc):
    return [None if not (b := f["ball"]) else [1920*b["u"], 1080*b["v"]] for f in doc["frames"]]


def infer(net, series):
    n = len(series)
    xy = np.array([p if p is not None else [np.nan, np.nan] for p in series], dtype=float)
    track = tennis_events.Observations("", np.arange(n), xy, 30., [np.arange(n)], None)
    votes = model.estimates(net, model.samples(track))
    for v in votes:
        if not (13 <= v["frame"] and v["known"] == v["frame"] + 13 < n
                and v["left"] >= 3 and v["right"] >= 3):
            raise ValueError("masked temporal context")
    return dict(n=n, visible=int(track.visible.sum()), source=canonical(series), votes=votes)


def series_for(q, key, row, source, stamp):
    if source == "reference":
        return provider(labels.read(q, row))
    return detected(replay.cached(key, row, source, stamp))


def run(inputs):
    inputs = inputs or INPUTS
    table = inventory()
    net, train = fit_frozen()
    stamp = replay.revision()
    impl = version()
    with zipfile.ZipFile(ARCHIVE) as z:
        for source in inputs:
            meta = dict(impl=impl, train=train, prediction=stamp, source=source)
            path = OUT / TAG / (source+".json")
            if path.exists():
                doc = load(path)
                if doc["meta"] != meta or set(doc["data"]) != set(table):
                    raise ValueError("invalid arc cache")
                for key, row in table.items():
                    if doc["data"][key]["source"] != canonical(series_for(z, key, row, source, stamp)):
                        raise ValueError("arc input changed")
                print("verified", source, flush=True)
                continue
            data = {key: infer(net, series_for(z, key, row, source, stamp)) for key, row in table.items()}
            if sum(x["n"] for x in data.values()) != 19835:
                raise ValueError("arc sample count")
            save(path, dict(meta=meta, data=data))
            print(source, len(data), sum(x["visible"] for x in data.values()),
                  sum(len(x["votes"]) for x in data.values()), flush=True)


def estimates(source):
    doc = load(OUT / TAG / (source+".json"))
    if doc["meta"]["impl"] != version() or doc["meta"]["source"] != source:
        raise ValueError("arc metadata changed")
    return doc["data"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", choices=INPUTS, action="append")
    run(parser.parse_args().input)
