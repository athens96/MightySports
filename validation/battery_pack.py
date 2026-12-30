"""Photo counts, role confusion and withheld duplicate checks."""
from collections import Counter
from common import OUT,load
import score_battery as scorer
from battery_run import SPLITS,ARMS,ROLES

TAG=scorer.TAG


def documents():
    for split in SPLITS:
        q=load(OUT/TAG/(split+".json"))
        if q["split"]!=split or len(q["records"])!=scorer.SIZES[split]:
            raise ValueError("wrong role data")
        yield q


def record(q):
    def check(k):
        r=q[k]
        by=r["by"]
        flags=[int(by[role]["tp"]) if by[role]["ref"]else None for role in ROLES]
        labels=[by[role]["named"] for role in ROLES]
        return dict(all=r["allNamed"],placed=r["allLocated"],center=r["allCenter"],
                    best=[by[role]["iou"]for role in ROLES],view=r["view"],hit=flags,labels=labels)
    return dict(key=q["name"],unique=q["unique"],triple=q["triple"],
                **{k:check(k)for k in ARMS})


def collect():
    groups={}
    counts=Counter()
    bytes_=set()
    for doc in documents():
        rows=doc["records"]
        counts.update(v["attributes"]["digital"]for v in rows)
        bytes_.update(v["attributes"]["sha256"]for v in rows)
        for key,part in (("total",rows),("unique",[r for r in rows if r["unique"]])):
            if scorer.aggregate(part)!=doc[key]:
                raise ValueError("battery totals changed")
        # All misses in all splits are available, not just hand-picked examples.
        misses=[record(r)for r in rows if not r["learned"]["allNamed"]or not r["rules"]["allNamed"]]
        groups[doc["split"]]=dict(total=doc["total"],unique=doc["unique"],misses=misses)
    assert sum(counts.values())==4090
    for doc in documents():
        for r in doc["records"]:
            if r["unique"]!=(counts[r["attributes"]["digital"]]==1):
                raise ValueError("wrong duplicate status")
    return dict(groups=groups,images=sum(counts.values()),files=len(bytes_),pixels=len(counts))


def csv_rows():
    for doc in documents():
        for item in doc["records"]:
            basic={k:item[k] for k in ("split","name","checked","unique","triple","field","black")}
            row=dict(**basic,width=item["attributes"]["w"],height=item["attributes"]["h"],raw_people=item["raw"]["people"])
            for r in ROLES:
                row["raw_"+r]=r in item["raw"]["positions"]
            for k in ARMS:
                q=item[k]
                row.update({k+"_"+a:q[a] for a in ("view","people","sampled","allLocated","allNamed","allCenter")})
                for role,x in q["by"].items():
                    row.update({k+"_"+role+"_"+v:x[v] for v in ("ref","pred","tp","located","center","iou","named")})
            yield row


if __name__=="__main__":
    d=collect()
    print(d["images"],d["files"],d["pixels"])
    for k,q in d["groups"].items():
        v=q["total"]
        print(k,v["trios"],v["learned"]["allNamed"],v["rules"]["allNamed"],v["allRaw"],v["learned"]["allLocated"])

