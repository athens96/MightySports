"""Publish aggregate comparisons and one row per BaseballCV held-out photo."""
from common import OUT, load
import score_diamond as score
from diamond_train import METHODS, TREES
from diamond_data import TAG as INDEX

TAG = score.TAG


def documents():
    for split in score.PARTS:
        data = load(OUT/TAG/(split+".json"))
        if data["split"] != split or not all(r["split"] == split for r in data["records"]):
            raise ValueError("split mismatch")
        yield data


def collect():
    index = load(OUT/(INDEX+".json"))
    groups, info, keys = {}, None, set()
    for doc in documents():
        split = doc["split"]
        check = score.aggregate(doc["records"])
        if check != doc["metrics"] or check["all"]["n"] != index["parts"][split]:
            raise ValueError("unexpected image totals")
        if info and doc["info"] != info:
            raise ValueError("model selection changed")
        info = doc["info"]
        groups[split] = check
        keys.update(r["sha"] for r in doc["records"])
    if len(keys) + info["train"] != sum(index["parts"].values()):
        raise ValueError("validation and test overlap")
    return dict(groups=groups, index=index, images=sum(index["parts"].values()), trees=TREES,
                train=info["train"], tune=info["tune"], methods=info["methods"])


def photo_rows():
    for doc in documents():
        for r in doc["records"]:
            basic = {"sha256":r["sha"], "file":r["name"], "split":r["split"], "references":r["balls"],
                     "labels":r["source"], "shared_boxes":r["overlap"], "glove_diagonals":r["glove"],
                     "train_rmse":r["nearest"], "train_similar":r["similar"], "role_split":r["roleSplit"],
                     "triple":r["triple"], "three_correct":r["roles"], "candidates":r["count"],
                     "any_correct":r["possible"]}
            for k in score.ARMS:
                arm = r["arms"][k]
                for col in ("call","hit","x","y"):
                    basic[k+"_"+col] = arm[col]
                if k in METHODS:
                    basic[k+"_votes"] = arm["votes"]
                    basic[k+"_top5"] = arm["any5"]
                if k == "football":
                    basic["football_candidates"] = arm["calls"]
                    basic["football_any"] = arm["any"]
            yield basic


def results(d):
    for split in score.PARTS:
        for k,m in d["groups"][split].items():
            for method in score.ARMS:
                a = m["arms"][method]
                threshold = d["methods"][method[:-1]]["tuned"]["minimum"] if method.endswith("T") else None
                both,role,ball,neither = a["joint"]
                yield dict(split=split,sample=k,method=method,min_votes=threshold,photos=m["n"],possible=m["possible"],
                           hits=a["tp"],calls=a["pred"],balls=a["ref"],precision=a["precision"],
                           recall=a["recall"],f1=a["f1"],photo_rate=a["image"],top5=a.get("any5"),
                           triples=m["triples"],both=both,triple_only=role,ball_only=ball,neither=neither)


if __name__ == "__main__":
    d = collect()
    print("rows",len(list(photo_rows())),len(list(results(d))))
    print("cuts",[(k,q["tuned"]) for k,q in d["methods"].items()])
    for k,r in d["groups"]["test"]["all"]["arms"].items():
        print(k,r)

