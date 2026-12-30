"""Cross-team defensive shape experiment. Test inference only sees feature arrays."""
from __future__ import annotations

import time
import cv2
import numpy as np
from common import CACHE, HERE, guard, file_hash, load, save
import attack_models
import shape_history as source
from shape_history import ARMS, NAMES, require

TAG = "shape-classifier"
TREES, MAX_DEPTH, MIN_NODE = 96, 14, 12
SEED = 58273


def revision():
    return guard(TAG, [HERE / f for f in ("shape_forest.py", "shape_history.py", "SHAPE_MEMORY.md",
                                           "attack_models.py", "attack_features.py")])


def folds():
    result = attack_models.folds()
    require(sorted(k for q in result for k in q["test"]) == sorted(source.layout.games("skill")),
            "unexpected holdout")
    return result


def identifier(fold):
    return "-".join(str(n) for n in fold["teams"])


def path(fold, arm):
    return CACHE / TAG / (identifier(fold) + "-" + arm + ".json")


def matrices(rows):
    values = [r["cases"][a]["x"] for r in rows for a in ARMS if r["cases"][a]["x"] is not None]
    features, = {len(q) for q in values}
    x, ok = {}, {}
    for a in ARMS:
        x[a] = np.zeros((len(rows), features), dtype=np.float32)
        ok[a] = np.zeros(len(rows), dtype=bool)
        for i, r in enumerate(rows):
            item = r["cases"][a]
            if item["x"] is not None:
                require(r["seen"] >= 5 and 5 <= item["n"] <= 10, "partial view below support")
                ok[a][i] = True
                x[a][i] = item["x"]
        require(np.isfinite(x[a]).all(), "missing values")
    y = np.array([NAMES.index(r["truth"]) if r["truth"] is not None else -1 for r in rows], dtype=np.int32)
    return x, ok, y


def train(x, y, seed):
    require(len(x) == len(y) and y.min() == 0 and y.max() < len(NAMES), "class domain")
    cv2.setNumThreads(1)
    cv2.setRNGSeed(int(seed))
    model = cv2.ml.RTrees_create()
    model.setMaxDepth(MAX_DEPTH)
    model.setMinSampleCount(MIN_NODE)
    model.setActiveVarCount(0)
    model.setCalculateVarImportance(False)
    model.setTermCriteria((cv2.TERM_CRITERIA_MAX_ITER, TREES, 0.))
    require(model.train(x, cv2.ml.ROW_SAMPLE, y), "model fit failed")
    return model


def winner(votes):
    require(votes.ndim == 2 and votes.shape[1] == len(NAMES) and (votes >= 0).all() and
            np.all(votes.sum(axis=1) == TREES), "vote counts")
    return votes.argmax(axis=1), votes.max(axis=1)


def predict(model, x, eligible):
    output = np.zeros((len(x), 2), dtype=np.int32)
    output[:, 0] = -1
    if not eligible.any():
        return output
    raw = model.getVotes(x[eligible], 0)
    classes = raw[0]
    require(len(set(classes.tolist())) == len(classes) and classes.min() == 0 and
            classes.max() < len(NAMES) and raw.shape[0] == eligible.sum()+1, "unexpected classes")
    votes = np.zeros((len(raw)-1, len(NAMES)), dtype=np.int32)
    votes[:, classes] = raw[1:]
    output[eligible] = np.column_stack(winner(votes))
    return output


def choose(votes, labels):
    """Pick the most permissive threshold satisfying the predeclared validation target."""
    require(len(votes) == len(labels), "tuning size")
    candidates = (votes[:, 0] > 0) & (labels >= 0)
    for cutoff in range(1, TREES + 1):
        shown = candidates & (votes[:, 1] >= cutoff)
        calls = int(shown.sum())
        hit = int(np.count_nonzero(shown & (votes[:, 0] == labels)))
        if calls >= 50 and hit*5 >= calls*4:
            return dict(minimum=cutoff, n=calls, correct=hit)
    return dict(minimum=None, n=0, correct=0)


def signature(fold, arm, rev, base, hashes):
    selected = fold["fit"] + fold["tune"] + fold["test"]
    return dict(code=rev, observer=base, library=cv2.__version__, fold=fold, arm=arm,
                inputs={key: hashes[key] for key in selected})


def evaluate(fold, arm, samples):
    ready = []
    outcomes = []
    for key in fold["fit"]:
        x, flags, y = samples[key]
        ix = flags[arm] & (y >= 0)
        ready.append(x[arm][ix])
        outcomes.append(y[ix])
    labels = np.concatenate(outcomes)
    x = np.concatenate(ready)
    counts = np.bincount(labels, minlength=len(NAMES))
    require(counts[1:].max() > 0 and x.shape[0] >= 1000, "insufficient training data")
    common = int(counts[1:].argmax()+1)
    model = train(x, labels, SEED+sum(fold["teams"])*53+ARMS.index(arm))
    tuning, truth = [], []
    for key in fold["tune"]:
        mat, flags, outcome = samples[key]
        tuning.append(predict(model, mat[arm], flags[arm]))
        truth.append(outcome)
    rule = choose(np.concatenate(tuning), np.concatenate(truth))
    records = {}
    for key in fold["test"]:
        mat, mask, _ = samples[key]
        records[key] = predict(model, mat[arm], mask[arm]).tolist()
    return dict(classes=counts.tolist(), common=common, rule=rule, queries=records)


def read(fold, arm, expected):
    result = load(path(fold, arm))
    require(result["signature"] == expected and sorted(result["queries"]) == sorted(fold["test"]), "fold changed")
    return result


def run():
    start = time.monotonic()
    base = source.revision()
    rev = revision()
    data, hashes = {}, {}
    for k in sorted(source.layout.games("skill")):
        data[k] = matrices(source.read(k, base))
        hashes[k] = file_hash(source.saved(k))
    for j, fold in enumerate(folds()):
        for arm in ARMS:
            sig = signature(fold, arm, rev, base, hashes)
            dest = path(fold, arm)
            if not dest.is_file():
                save(dest, dict(signature=sig, **evaluate(fold, arm, data)))
            read(fold, arm, sig)
        print(j+1, "of 18", round(time.monotonic()-start, 2), flush=True)


if __name__ == "__main__":
    run()

