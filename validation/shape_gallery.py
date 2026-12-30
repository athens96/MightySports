"""Mirrored walkthroughs per match, retaining the same case selection rule."""
from common import HERE, OUT, load, save, guard, file_hash
import shape_cases as step
import shape_history as source
import shape_counts as scores
import shape_forest as model
from shape_history import require

TAG = "shape-gallery"


def version():
    return guard(TAG, [HERE / name for name in ("shape_gallery.py", "shape_cases.py", "SHAPE_MEMORY.md")])


def run():
    totals = scores.collect()
    code = version()
    base = totals["source"]
    hashes = {k:file_hash(source.saved(k)) for k in source.layout.games("skill")}
    for fold in model.folds():
        models = {a:model.read(fold, a, model.signature(fold, a, totals["classifier"], base, hashes))
                  for a in source.ARMS}
        for k in fold["test"]:
            rows = source.read(k, base)
            choices = scores.decisions(rows, models, k)
            pool = {name:[] for name in step.CASES}
            for i, (q, g) in enumerate(zip(rows, choices, strict=True)):
                for name in step.qualifies(q, g):
                    pool[name].append((q["tick"], i))
            examples = []
            for name, ticks in pool.items():
                for t, i in sorted(ticks):
                    if any(abs(t - r["tick"]) <= 60 for r in examples):
                        continue
                    q = step.picture(k, rows[i], choices[i], models, i)
                    if q:
                        examples.append(dict(kind=name, beforeFilter=len(ticks), **q))
                        break
            doc = dict(key=k, code=code, source=file_hash(OUT / scores.TAG / "scores.json"),
                       count={a:len(t) for a, t in pool.items()}, examples=examples)
            save(OUT / TAG / (k+".json"), doc)
            print(k,len(examples),flush=True)
    print("scenes",len(collect()))


def collect():
    examples = []
    numbers = {k:0 for k in step.CASES}
    code = version()
    stamp = file_hash(OUT / scores.TAG / "scores.json")
    for k in sorted(source.layout.games("skill")):
        doc = load(OUT / TAG / (k+".json"))
        require(doc["key"] == k and doc["code"] == code and doc["source"] == stamp, "mixed walkthroughs")
        for a,n in doc["count"].items():
            numbers[a] += n
        examples.extend(doc["examples"])
    require(len({(q["kind"],q["key"]) for q in examples}) == len(examples), "duplicate case")
    for sample in step.collect():
        first = next(q for q in examples if q["kind"] == sample["kind"])
        require(sample["beforeFilter"] == numbers[sample["kind"]] and
                sample == {**first, "beforeFilter":sample["beforeFilter"]}, "different selection")
    return examples


if __name__ == "__main__":
    run()

