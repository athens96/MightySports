"""Descriptive sensitivity across 9 broadcasts. Keep split results primary."""
from itertools import combinations_with_replacement
from math import factorial, prod
from collections import Counter

from score_controls import ORDER, PAIRS
import trial_score

NATIVE = ("standard", "detail")
FIELDS = ("labels", "linked", "predicted", "unlinked", "tight", "loose", "high", "highHits")


def bootstrap(n):
    """All n**n equiprobable samples represented by multisets and multiplicities."""
    ans = []
    for group in combinations_with_replacement(range(n), n):
        counts = Counter(group)
        ans.append((tuple(counts.items()), factorial(n)//prod(factorial(v) for v in counts.values())))
    if sum(v for _, v in ans) != n**n:
        raise ValueError("bootstrap mass")
    return ans


def bounds(samples, n, delta):
    mass = Counter()
    for s, weight in samples:
        value = sum(delta[i]*c for i,c in s)/sum(n[i]*c for i,c in s)
        mass[value] += weight
    with_replacement = len(n)**len(n)
    values = []
    acc = 0
    for x, count in sorted(mass.items()):
        acc += 40*count
        if not values and acc >= with_replacement:
            values.append(x)
        if acc >= 39*with_replacement:
            return values+[x]
    raise ValueError("invalid quantile")


def source(cell, src, panel):
    item = cell["fixtures"][src]
    c = {k: item["counts"][k] for k in FIELDS}
    docs = [q for q in cell["clips"] if q["seq"].rsplit("_c", 1)[0] == src]
    if panel == "train":
        docs = [trial_score.document(q, "original") for q in docs]
    if len(docs) != item["clips"] or not c["labels"]:
        raise ValueError("source clips")
    labels = {}
    hits = set()
    for q in docs:
        for r in q["reviewed"]:
            key = (q["seq"], r["start"])
            if key in labels:
                raise ValueError("duplicate pass")
            labels[key] = (r["passer"], r["end"], r["receiver"], r["quality"])
            if r["match"] is not None:
                hits.add(key)
    if (len(labels),len(hits),sum(v[-1]=="H" for v in labels.values()),
            sum(labels[k][-1]=="H" for k in hits),c["linked"]+c["unlinked"]) != (
            c["labels"],c["linked"],c["high"],c["highHits"],c["predicted"]):
        raise ValueError("wrong source counts")
    return c, labels, hits


def collect(first, second):
    if set(first["ids"]) & set(second["ids"]):
        raise ValueError("broadcast overlap")
    rows, pooled = [], {k:set() for k in ORDER}
    for split, panel in (("val", first), ("train", second)):
        for k in panel["ids"]:
            labels = None
            values = {}
            for arm in ORDER:
                cell = panel["cells"][arm]
                c, refs, hits = source(cell, k, split)
                if labels is not None and refs != labels:
                    raise ValueError("unpaired source")
                labels = refs
                if pooled[arm] & hits:
                    raise ValueError("duplicate source")
                pooled[arm].update(hits)
                values[arm] = c
            q = panel["cells"]["standard"]["fixtures"][k]
            rows.append(dict(id=k, split=split, fixture=q["fixture"], clips=q["clips"], cells=values))
    ns = [r["cells"]["standard"]["labels"] for r in rows]
    if (len(ns),sum(ns),sum(r["clips"] for r in rows)) != (9,160,30):
        raise ValueError("wrong joint panel")
    samples = bootstrap(len(ns))
    pairs = []
    for left,right in (NATIVE,*PAIRS):
        a,b = pooled[left],pooled[right]
        delta = [r["cells"][right]["linked"]-r["cells"][left]["linked"] for r in rows]
        if sum(delta) != len(b) - len(a):
            raise ValueError("unpaired totals")
        pairs.append(dict(left=left,right=right, shared=len(a&b),first=len(a-b),second=len(b-a),
              neither=sum(ns)-len(a|b), more=sum(d>0 for d in delta), fewer=sum(d<0 for d in delta),
              tied=sum(d==0 for d in delta), effect=sum(delta)/sum(ns),
              equal=sum(d/n for d,n in zip(delta,ns))/len(ns),interval=bounds(samples,ns,delta),
              removed=[(sum(delta)-d)/(sum(ns)-n) for d,n in zip(delta,ns)]))
    return dict(rows=rows,pairs=pairs,labels=sum(ns),sets=len(samples),total=len(ns)**len(ns))


def csv_rows(data):
    for row in data["rows"]:
        for k,col in row["cells"].items():
            yield dict(split=row["split"], source=row["id"], fixture=row["fixture"], clips=row["clips"],
                       cell=k, app_setting=k in NATIVE, **col)


if __name__ == "__main__":
    import score_controls
    d = collect(score_controls.collect(),trial_score.collect())
    for p in d["pairs"]:
        print(p["left"],p["right"],p["shared"],p["first"],p["second"],p["neither"],
              p["more"],p["fewer"],p["effect"],p["equal"],p["interval"],min(p["removed"]),max(p["removed"]))

