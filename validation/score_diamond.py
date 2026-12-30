"""Check a single center against held-out images and join independently run player roles."""
from __future__ import annotations

import math
from collections import Counter
import numpy as np

import battery_pack
import diamond_cut as cut
import diamond_data as data
import diamond_features as features
import diamond_train as trees
import diamond_transfer as other
from common import HERE, OUT, guard, load, save, file_hash, rates, ratio

TAG = "diamond-score"
ARMS = ("rule", "football", "patch", "position", "patchT", "positionT")
PARTS = ("val", "test")
CASES = ("all", "one", "multiple", "near", "far", "similar", "different", "triple", "official")


def glove_distance(label):
    """Use image-plane pixel distance and the diagonal of the nearest labeled glove."""
    gloves = label["coco"].get("glove", [])
    if len(label["boxes"]) != 1 or not gloves:
        return None
    dx, dy = features.COORDS
    x, y, w, h = label["boxes"][0]
    candidates = []
    for a, b, u, v in gloves:
        d = math.hypot((x + w / 2 - a - u / 2) * dx, (y + h / 2 - b - v / 2) * dy)
        candidates.append((d, math.hypot(u * dx, v * dy)))
    distance, diagonal = min(candidates)
    return distance / diagonal


def leading(points, refs, minimum=None, confidence=None):
    called = len(points) > 0 and (minimum is None or confidence >= minimum)
    if not called:
        return dict(call=False, hit=False, x=None, y=None)
    first = points[0]
    return dict(call=True, hit=bool(trees.inside(points[:1], refs).any()),
                x=round(float(first[0]), 5), y=round(float(first[1]), 5))


def rank_candidates(info, method, predictions, pixels, refs):
    votes, top = predictions["votes"], predictions["ids"]
    n = min(5, len(pixels))
    if not (len(votes) == n == len(top) == len(set(top)) and
            all(0 <= x < len(pixels) for x in top) and votes == sorted(votes, reverse=True) and
            all(0 <= v <= trees.TREES for v in votes)):
        raise ValueError("invalid predictions")
    choices = pixels[np.array(top, int)]
    vote = votes[0] if votes else None
    minimum = info["methods"][method]["tuned"]["minimum"]
    first = leading(choices, refs)
    first.update(votes=vote, any5=bool(trees.inside(choices, refs).any()))
    return first, leading(choices, refs, minimum, vote)


def score(r, label, role, info, saved_models, detector):
    rec = load(trees.output(r))
    if rec["models"] != saved_models or (rec["sha"], rec["split"]) != (r["sha"],r["split"]):
        raise ValueError("predictions are from a different run")
    photo = features.read(r, info["feature"])
    if str(photo["decoded"]) != r["pixels"]:
        raise ValueError("wrong photo")
    xy = photo["xy"]
    truth = label["boxes"]
    expert = other.read(r, detector)
    converted = np.asarray(expert, float).reshape(-1, 3)[:, :2] * features.COORDS
    arms = {"rule":leading(xy, truth), "football":leading(converted, truth)}
    arms["football"].update(calls=len(expert), any=bool(trees.inside(converted, truth).any()))
    for method in trees.METHODS:
        arms[method], arms[method+"T"] = rank_candidates(info, method, rec["methods"][method], xy, truth)
    if role is not None and (role["attributes"]["digital"] != r["pixels"] or
                             role["attributes"]["sha256"] != r["sha"] or
                             role["split"] != r["sources"]["roles"]["split"]):
        raise ValueError("wrong role image or split")
    if (role is not None) != ("roles" in r["sources"]):
        raise ValueError("missing join")
    triple = bool(role and role["triple"])
    g = glove_distance(label)
    return dict(sha=r["sha"], name=r["name"], split=r["split"],
                source="coco" if label["coco"] else "yolo", overlap=label["overlap"],
                balls=len(truth), glove=g, nearest=r["nearest"], similar=r["similar"],
                roleSplit=role["split"] if role else None, triple=triple,
                roles=role["learned"]["allNamed"] if triple else None, count=len(xy),
                possible=bool(trees.inside(xy, truth).any()), arms=arms)


def included(row, key):
    g = row["glove"]
    return {
        "all":True, "one":row["balls"] == 1, "multiple":row["balls"] > 1,
        "near":g is not None and g <= 1., "far":g is not None and g > 1.,
        "similar":row["similar"], "different":not row["similar"],
        "triple":row["triple"], "official":row["triple"] and row["roleSplit"] == row["split"],
    }[key]


def subset(rows):
    n = len(rows)
    total = sum(r["balls"] for r in rows)
    possible = sum(r["possible"] for r in rows)
    eligible = [r for r in rows if r["triple"]]
    roles = sum(r["roles"] for r in eligible)
    arms = {}
    for arm in ARMS:
        calls = sum(r["arms"][arm]["call"] for r in rows)
        hits = sum(r["arms"][arm]["hit"] for r in rows)
        counts = Counter((r["roles"], r["arms"][arm]["hit"]) for r in eligible)
        joint = [counts[a,b] for a,b in ((True,True),(True,False),(False,True),(False,False))]
        q = rates(hits,calls,total)
        q.update(image=ratio(hits,n), joint=joint)
        if arm in trees.METHODS:
            q["any5"] = sum(r["arms"][arm]["any5"] for r in rows)
            if not hits <= q["any5"] <= possible:
                raise ValueError("inconsistent ranking")
        if arm == "football":
            q["any"] = sum(r["arms"][arm]["any"] for r in rows)
        if sum(joint) != len(eligible) or sum(joint[:2]) != roles or joint[0]+joint[2] > hits:
            raise ValueError("inconsistent counts")
        arms[arm] = q
    comparison = Counter((r["arms"]["patch"]["hit"],r["arms"]["position"]["hit"]) for r in rows)
    pair = [comparison[a,b] for a,b in ((True,True),(True,False),(False,True),(False,False))]
    return dict(n=n, refs=total, possible=possible, triples=len(eligible), roles=roles, pair=pair, arms=arms)


def aggregate(rows):
    if len({r["sha"] for r in rows}) != len(rows):
        raise ValueError("duplicate image")
    sets = {name:subset([r for r in rows if included(r,name)]) for name in CASES}
    for a,b in (("one","multiple"),("similar","different")):
        for metric in ("n","refs","possible","triples","roles"):
            if sets[a][metric]+sets[b][metric] != sets["all"][metric]:
                raise ValueError("incomplete subgroup")
    return sets


def main():
    guard(TAG,[HERE/k for k in ("score_diamond.py","diamond_data.py","diamond_features.py",
             "diamond_cut.py","diamond_train.py","diamond_transfer.py","score_battery.py","DIAMOND.md")])
    info = load(trees.INFO)
    assert info["version"] == trees.signature() and info["feature"] == features.version()
    assert info["records"] == file_hash(cut.FILE) and load(cut.FILE)["revision"] == cut.signature()
    chosen = cut.read()
    if len({r["pixels"] for r in chosen}) != len(chosen) or any(r["duplicates"] for r in chosen):
        raise ValueError("unexpected duplicate, review split")
    assert len(chosen)==5539 and info["train"]==3620 and info["tune"]==772
    for method,d in info["methods"].items():
        assert d["sha"] == file_hash(trees.FOLDER/(method+".xml"))
    labels = data.labels()
    phc = {r["attributes"]["sha256"]:r for d in battery_pack.documents() for r in d["records"]}
    if len(phc)!=4090:
        raise ValueError("unexpected size")
    sig = other.revision()
    saved_models = file_hash(trees.INFO)
    for split in PARTS:
        rows = [score(r,labels[r["sha"]],phc.get(r["sha"]),info,saved_models,sig) for r in cut.read(split)]
        metrics = aggregate(rows)
        if split=="val":
            for k in trees.METHODS:
                gold = info["methods"][k]["tuned"]
                assert all(metrics["all"]["arms"][k+"T"][j]==v for j,v in gold.items() if j!="minimum")
        save(OUT/TAG/(split+".json"),dict(split=split, info=info, metrics=metrics, records=rows))
        for name,m in metrics.items():
            print(split,name,m["n"],m["refs"],m["possible"],[m["arms"][a]["tp"] for a in ARMS],
                  m["arms"]["position"]["joint"],flush=True)


if __name__ == "__main__":
    main()

