"""Score all releases including negative labels. Preserve same-pass denominators."""
from __future__ import annotations

from collections import Counter
import numpy as np

from common import OUT, HERE, rates, file_hash, ratio, save, load, guard
import shape_forest as study
import shape_history as source
from shape_history import ARMS, NAMES, require

TAG = "shape-results"
MODES = ("top", "clear", "frequent", "guess", "careful")
BINS = ("few", "some", "many", "ten")
LAGS = ("upToOne", "upToTwo", "upToThree")


def revision():
    return guard(TAG, [HERE / f for f in ("shape_counts.py", "shape_forest.py", "shape_history.py", "SHAPE_MEMORY.md")])


def bin_for(n):
    return "few" if n < 5 else "some" if n < 8 else "many" if n < 10 else "ten"


def decode(vote, eligible, config, reading):
    category, count = vote
    require((category >= 0) == eligible and -1 <= category < len(NAMES) and 0 <= count <= study.TREES,
            "vote boundary")
    require((count > 0) == eligible and (not eligible or config["classes"][category] > 0), "out of domain")
    minimum = config["rule"]["minimum"]
    predicted = NAMES[category] if category > 0 else None
    return dict(top=reading["top"], clear=reading["top"] if reading["clear"] else None,
                frequent=NAMES[config["common"]] if eligible else None,
                guess=predicted, careful=predicted if minimum and count >= minimum else None)


def decisions(rows, models, key):
    result = []
    for i, r in enumerate(rows):
        choices = {}
        for arm in ARMS:
            model, case = models[arm], r["cases"][arm]
            votes = model["queries"][key]
            require(len(votes) == len(rows), "different events")
            choices[arm] = decode(votes[i], case["x"] is not None, model, case)
        result.append(dict(truth=r["truth"], seen=r["seen"], group=bin_for(r["seen"]), choices=choices))
    return result


def measure(ref, guesses):
    n, positives, outputs = len(ref), 0, 0
    hit = line = any_ = false = 0
    for name, guess in zip(ref, guesses, strict=True):
        require(name in NAMES and guess not in ("0", ""), "unscored pass")
        if name != "0":
            positives += 1
        if guess:
            outputs += 1
            if name == "0":
                false += 1
            else:
                any_ += 1
                hit += name == guess
                line += name[0] == guess[0]
    require(0 <= hit <= line <= any_ <= positives and outputs == any_ + false, "label counts")
    return dict(n=n, negative=n-positives, suppressed=n-outputs, falsePresence=false,
                wrongName=any_-hit, noAnswer=positives-any_, exact=rates(hit, outputs, positives),
                back=rates(line, outputs, positives), presence=rates(any_, outputs, positives))


def transition(y, first, second):
    counts = Counter(dict.fromkeys(("n", "both", "new", "lost", "kept", "changed", "same",
                                   "gain", "loss", "newTrue", "newFalse", "addedNegative",
                                   "removedNegative"), 0))
    for gold, a, b in zip(y, first, second, strict=True):
        counts["n"] += 1
        if b and not a:
            counts["new"] += 1
            counts["newTrue" if b == gold else "newFalse"] += 1
        if a and not b:
            counts["lost"] += 1
        if a and b:
            counts["both"] += 1
            counts["kept" if a == b else "changed"] += 1
        if (a == gold) == (b == gold):
            counts["same"] += 1
        else:
            counts["gain" if b == gold else "loss"] += 1
        if gold == "0":
            counts["addedNegative"] += int(bool(b and not a))
            counts["removedNegative"] += int(bool(a and not b))
    require(counts["newTrue"]+counts["newFalse"] == counts["new"] and
            counts["both"] == counts["kept"]+counts["changed"] and
            counts["gain"]+counts["loss"]+counts["same"] == len(y), "change accounting")
    return dict(counts)


def metric_table(rows):
    y = [r["truth"] for r in rows]
    return {a: {m: measure(y, [r["choices"][a][m] for r in rows]) for m in MODES} for a in ARMS}


def error_profile(rows):
    result = {}
    for j, lag in enumerate(LAGS):
        raw = [d for r in rows for delay, d in r["cases"]["sec3"]["held"] if 10*j < delay <= 10*j+10]
        distances = [v for v in raw if v is not None]
        result[lag] = dict(n=len(raw), paired=len(distances),
                           median=round(float(np.median(distances)), 4) if distances else None,
                           p90=round(float(np.quantile(distances, .9)), 4) if distances else None,
                           beyond5=sum(v > 5 for v in distances))
    return result


def bootstrap(games, first, second):
    def array(arm, mode):
        return np.array([[g["metrics"][arm][mode]["exact"][k] for k in ("tp", "pred", "ref")] for g in games])
    a, b = array(*first), array(*second)
    rng = np.random.default_rng(2237)
    draw = rng.integers(0, len(games), (10000, len(games)))
    def both(x):
        pooled = x[draw].sum(axis=1)
        pooled = np.vstack([x.sum(axis=0), pooled])
        return 2*pooled[:, 0] / (pooled[:, 1]+pooled[:, 2])
    delta = both(b) - both(a)
    lo, hi = np.quantile(delta[1:], [.025, .975])
    per_game = b[:, 0]*(a[:,1]+a[:,2]) - a[:,0]*(b[:,1]+b[:,2])
    return dict(first=first, second=second, delta=round(float(delta[0]),6),
                lo=round(float(lo),6), hi=round(float(hi),6), wins=int((per_game>0).sum()),
                ties=int((per_game==0).sum()), losses=int((per_game<0).sum()))


def group(rows, games):
    valid = [r for r in rows if r["truth"] is not None]
    reference = [r["truth"] for r in valid]
    metrics = metric_table(valid)
    gains = {m: transition(reference, [r["choices"]["now"][m] for r in valid],
                           [r["choices"]["sec3"][m] for r in valid]) for m in MODES}
    pairs = [(("now", m), ("sec3", m)) for m in MODES] + [
        ((a,"top"), (a,"guess")) for a in ARMS]
    uncertainty = [bootstrap(games, a, b) for a, b in pairs]
    visibility = {k: metric_table([r for r in valid if r["group"] == k]) for k in BINS}
    classes = {}
    counts = Counter(reference)
    for label in NAMES:
        match = [r for r in valid if r["truth"] == label]
        classes[label] = dict(n=len(match), arms={a: {} for a in ARMS})
        for a in ARMS:
            for m in MODES:
                guesses = [row["choices"][a][m] for row in match]
                classes[label]["arms"][a][m] = dict(calls=sum(bool(v) for v in guesses),
                    hits=sum(v == label for v in guesses), missing=guesses.count(None))
    supported = []
    for a in ARMS:
        both = [r for r in valid if r["choices"][a]["top"] and r["choices"][a]["frequent"]]
        supported.append(dict(arm=a, **{m: measure([r["truth"] for r in both],
                            [r["choices"][a][m] for r in both]) for m in MODES}))
    require(counts["0"] == 5778 and len(counts) == 18 and len(rows) == 16072 and
            len(valid) == 15161, "invalid release sample")
    return dict(metrics=metrics, gains=gains, confidence=uncertainty, visible=visibility,
                classes=classes, overlap=supported, n=len(rows), known=len(valid),
                none=len(rows)-len(valid), positive=len(valid)-counts["0"])


def results():
    base, rev, score = source.revision(), study.revision(), revision()
    games, folds, readings, retained = [], [], [], []
    files = {k:file_hash(source.saved(k)) for k in source.layout.games("skill")}
    for j, fold in enumerate(study.folds()):
        models = {a:study.read(fold, a, study.signature(fold, a, rev, base, files)) for a in ARMS}
        folds.append(dict(number=j+1, held=fold["test"], fit=len(fold["fit"]), tune=len(fold["tune"]),
                          excluded=len(fold["skip"]), arms={a:dict(trained=sum(q["classes"]), common=NAMES[q["common"]],
                          **q["rule"]) for a, q in models.items()}))
        for key in fold["test"]:
            rows = source.read(key, base)
            choices = decisions(rows, models, key)
            scored = [r for r in choices if r["truth"] is not None]
            games.append(dict(key=key, fold=j+1, n=len(rows), known=len(scored), metrics=metric_table(scored)))
            readings.extend(choices)
            retained.extend(dict(cases={"sec3":{"held":r["cases"]["sec3"]["held"]}}) for r in rows if r["truth"] is not None)
    games.sort(key=lambda g:g["key"])
    return dict(code=score, classifier=rev, source=base, games=games, folds=folds,
                errors=error_profile(retained), **group(readings, games))


def check(data):
    require(len(data["games"]) == 20 and len(data["folds"]) == 18 and
            sum(g["known"] for g in data["games"]) == data["known"] == 15161, "missing game")
    require(data["positive"] == 9383 and data["none"] == 911, "annotation totals")
    for a in ARMS:
        for m in MODES:
            q = data["metrics"][a][m]
            ex = q["exact"]
            require((q["negative"], ex["ref"]) == (5778, 9383) and
                    q["falsePresence"] + q["wrongName"] == ex["fp"] and q["wrongName"] + q["noAnswer"] == ex["fn"]
                    and q["n"] == q["suppressed"] + ex["pred"], "different definitions")
            for k in ("tp","pred","ref"):
                require(ex[k] == sum(g["metrics"][a][m]["exact"][k] for g in data["games"]) ==
                        sum(v[a][m]["exact"][k] for v in data["visible"].values()), "group aggregation")
            require(ex["tp"] == sum(v["arms"][a][m]["hits"] for v in data["classes"].values()) and
                    ex["pred"] == sum(v["arms"][a][m]["calls"] for v in data["classes"].values()), "classes")
        require(data["metrics"][a]["careful"]["exact"]["pred"] <= data["metrics"][a]["guess"]["exact"]["pred"],
                "selectivity")
    for m in MODES:
        old, new = [data["metrics"][a][m] for a in ("now","sec3")]
        t = data["gains"][m]
        require(new["exact"]["tp"]-old["exact"]["tp"] == t["gain"]-t["loss"] and
                new["falsePresence"]-old["falsePresence"] == t["addedNegative"]-t["removedNegative"],
                "paired denominator")
    for arm, (n, tp) in {"now":(1902,725), "provider":(9342,4153)}.items():
        r = data["metrics"][arm]["top"]
        require((r["presence"]["tp"], r["exact"]["tp"]) == (n,tp), "app mismatch")
    return data


def collect():
    data = load(OUT / TAG / "scores.json")
    require((data["source"],data["classifier"],data["code"]) ==
            (source.revision(), study.revision(), revision()), "stale history")
    return check(data)


if __name__ == "__main__":
    data = check(results())
    save(OUT / TAG / "scores.json", data)
    for a, methods in data["metrics"].items():
        print(a, {m:(v["exact"]["tp"], v["exact"]["pred"], v["falsePresence"]) for m,v in methods.items()})

