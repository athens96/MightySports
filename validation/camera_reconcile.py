"""Cross-check older fieldmarks scores with the new full-population columns."""
from __future__ import annotations

from collections import Counter
from pathlib import Path
import time

from common import HERE,OUT,file_hash,guard,load,save
from camera_inventory import require
import camera_inventory as source
import camera_check as audit
import camera_truth as labels
import field_truth as field

TAG="mark-repeat"
RESULT=OUT/TAG/"agreement.json"


def version():
    return guard(TAG,[HERE/k for k in ("camera_reconcile.py","camera_check.py","camera_truth.py",
                                     "camera_inventory.py","field_truth.py","score_field.py","field.py")])


def earlier(kind):
    doc=load(OUT/"fieldmarks"/(audit.COLD[kind]+".json"))
    require(doc["kind"]==audit.COLD[kind],"baseline kind")
    records={(r["sequence"],r["image"]):r for r in doc["rows"]}
    require(len(records)==len(doc["rows"]),"duplicate comparison key")
    return records


def observed(kind):
    images=audit.baseline(kind)
    if kind=="test":
        with source.archive(kind,True)as z:
            for r in source.read(kind,source.version()):
                ref=labels.reference(z,kind,r)
                name=ref.name
                item=images.pop(name)
                require(ref.jpeg==item["digest"],"baseline image")
                metrics=audit.evaluate(dict(app=item["matrix"]),ref.pixels,ref.metres,ref.segments)
                yield name,item["sequence"],len(ref.metres),metrics["app"]
    else:
        for name,world in field.world_refs(kind):
            item=images.pop(name)
            mask,pixels=field.visible_grid(world)
            measures=audit.evaluate(dict(app=item["matrix"]),pixels[mask],field.GRID[mask],mask=mask)
            yield name,item["sequence"],int(mask.sum()),measures["app"]
    require(not images,"unread images")


def review(kind,rows=None):
    records=earlier(kind)
    if rows is None:
        stream=observed(kind)
    else:
        stream=((r["file"],"sn"if kind=="test"else r["game"],r["ref"],r["result"]["app"])for r in rows)
    counts=Counter()
    for name,seq,n,metrics in stream:
        expected=records.pop((seq,Path(name).stem))
        known=expected["fit"]or {}
        require(expected["anchors"]==n and expected["mapped"]==bool(metrics["mapped"]) and
                known.get("count",0)==metrics["measured"]and known.get("hits",0)==metrics["hit"]and
                known.get("median")==metrics["median"] and expected.get("lineError")==metrics["line"],
                "previous agreement "+name)
        for k in ("10","30"):
            v=expected.get("delta"+k,{})
            require(v.get("n",0)==metrics["span"+k]and v.get("median")==metrics["med"+k],"span agreement")
        counts.update(images=1,ref=n,mapped=metrics["mapped"],measured=metrics["measured"],hit=metrics["hit"],
                      good=metrics["goodPhoto"],span10=metrics["span10"],span30=metrics["span30"])
    require(not records,"uncompared rows")
    return counts


def source_check():
    return dict(code=version(),inputs={kind:file_hash(OUT/"fieldmarks"/(label+".json"))
                for kind,label in audit.COLD.items()},index=file_hash(source.INDEX))


def collect():
    data=load(RESULT)
    require(data["source"]==source_check(),"agreement version")
    return data["counts"]


if __name__=="__main__":
    begin=time.monotonic()
    stamps=source_check()
    checks={}
    for kind in audit.COLD:
        checks[kind]=review(kind)
        print(kind,checks[kind],round(time.monotonic()-begin,2),flush=True)
    save(RESULT,dict(source=stamps,counts=checks))

