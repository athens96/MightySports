from __future__ import annotations
from common import OUT
import shape_cases
import shape_gallery
import shape_counts as scores
import shape_history

TAG = scores.TAG


def collect():
    data = scores.collect()
    data["examples"] = shape_gallery.collect()
    return data


def flat(q, head=""):
    result = {}
    for k,v in q.items():
        if isinstance(v, dict):
            result.update(flat(v, head+k+"_"))
        else:
            result[head+k]=v
    return result


def csv_files(data):
    return {
        "held-pass.csv":[dict(game=g["key"], fold=g["fold"], arm=a, mode=k, passes=g["n"],
                          **flat(q)) for g in data["games"] for a, block in g["metrics"].items() for k,q in block.items()],
        "held-types.csv":[dict(reference=label, n=row["n"], arm=a, mode=m, **q)
                          for label,row in data["classes"].items() for a,block in row["arms"].items() for m,q in block.items()],
        "held-rules.csv":[dict(fold=f["number"], test=" ".join(f["held"]), fit=f["fit"], tune=f["tune"],
                          skipped=f["excluded"], arm=a, **q) for f in data["folds"] for a,q in f["arms"].items()],
        "held-coverage.csv":[dict(bin=name, arm=arm, mode=m, **flat(z)) for name,row in data["visible"].items()
                             for arm,block in row.items() for m,z in block.items()],
    }

