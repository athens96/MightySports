"""Keep the original edition: test earlier official frame files on the very same UUIDs in a supplement."""
from __future__ import annotations

import re
from collections import Counter
from pathlib import Path

from common import OUT, RAW, HERE, SOCCER, guard, save, load, rates, file_hash
from fetch import is_valid
import layout
import snapshots
from moment_source import require

TAG = "moment-archive"
BAD = "3845506"
MISSING = ("3837706", "3877115", "3877170", "3877194", "3895158", "3895266", "3895309")
BACKFILL = {**{k: "533862946a73608c134d18b78226b6371ce7173c" for k in MISSING[-3:]},
            BAD:"a739889b3ab81ee2ed61b32f7eb7dad52241b511"}
EDITION = "4b73468fc5b0f1950f9f66fada70ad3a4f9327cb"


def version():
    return guard(TAG,[HERE/p for p in ("moment_archive.py","MOMENT_COVERAGE.md","snapshot.mjs",
                                         "layout_core.mjs","layout.py","snapshots.py","moment_source.py")]
                 + list((SOCCER/"web").glob("*.mjs")))


def unpaired():
    orphans = set()
    table = []
    for k in (*MISSING,BAD):
        events,frames = layout.files(k,"stats360")
        keys = {v["id"] for v in load(events)}
        binary = frames.read_bytes()
        invalid = binary.count(b"\0")
        query = dict(key=k, zero=invalid, events=len(keys))
        if k == BAD:
            require(invalid==16384, "bad bytes changed")
        else:
            data = load(frames)
            coords = {v["event_uuid"] for v in data}
            require(len(coords)==len(data)>0 and not keys&coords and not orphans&coords, "original join")
            orphans.update(coords)
            query.update(frames=len(coords))
        table.append(query)
    require(len(orphans)==23840, "unjoined 360 keys")
    # ID formats and row counts are checked again: no temporal, roster or filename fallback.
    expected = {Path(path).stem for name in ("stats360","stats-more") for path in
                load(OUT/(name+"-inputs.json")) if "/events/" in path}
    require(len(expected)==3961, "missing event files")
    find_ids = re.compile(rb'"id"\s*:\s*"([0-9a-f-]{36})"')
    hits = total = 0
    for k in sorted(expected):
        current = {s.decode("ascii") for s in find_ids.findall((snapshots.BASE/"events"/(k+".json")).read_bytes())}
        total += len(current)
        hits += len(orphans&current)
    require(total == 13911986 and hits == 0, "different corpus")
    return dict(original=table, missing=len(orphans), matches=len(expected), searched=total, hits=hits)


def evaluate(key, events, frames, compute, predict):
    pitch = snapshots.evaluate(key,events,frames,compute)
    rows,batch,totals = layout.registered(events,frames)
    ranking = predict(key,batch)
    sample = Counter(snapshots.reduction(pitch["rows"]))
    n = len(rows)
    require(totals["views"]==n==sample["n"]+pitch["summary"].get("noOwner",0),"different repair coverage")
    controls = {}
    for j,role in enumerate(("attack","defence")):
        ranked,top,three = 0,0,0
        for pair,row in zip(ranking["results"],rows,strict=True):
            names=pair[j].get("top",[])
            if names:
                ranked+=1
                top+=names[0]==row[role]["label"]
                three+=row[role]["label"] in names
        controls[role] = dict(n=n, ranked=ranked, top=top, three=three)
    return dict(views=n,pressure=dict(n=sample["n"],able=sample["able"],
                                    **rates(sample["jointUnder"],sample["joint"],sample["checkedPress"])),
                **controls)


def earlier():
    trials = []
    metadata = load(OUT/"archive360-inputs.json")
    require(len(metadata)==7,"prior files")
    with snapshots.engine() as compute,layout.engine() as predict:
        for keypath, info in sorted(metadata.items()):
            p = RAW/keypath
            k,rev = p.parent.name,p.stem
            require(k in BACKFILL and is_valid(p,info["size"],info["digest"]) and info["url"] ==
                    f"https://raw.githubusercontent.com/hudl/open-data/{rev}/data/three-sixty/{k}.json",
                    "source identity")
            old = load(p)
            events = load(layout.files(k,"stats360")[0])
            plain = {e["id"]for e in events if e["type"]["name"]=="Pass" and e["period"]<=4 and
                     "type" not in e["pass"]}
            ids = {q["event_uuid"]for q in old}
            paired = ids & {e["id"]for e in events}
            selected = rev==BACKFILL[k]
            item = dict(key=k, rev=rev, frames=len(old), linked=len(paired), plain=len(plain),
                        joined=len(plain&ids), selected=selected)
            if selected:
                require(len(old)==len(paired)>0, "not fully linked")
                item.update(evaluate(k,events,old,compute,predict))
            trials.append(item)
    return trials


def totals(docs):
    pressure = [d["pressure"]for d in docs]
    result = {k:sum(q[k] for q in pressure) for k in ("n","able","tp","pred","ref")}
    return dict(views=sum(d["views"] for d in docs),**result)


def summary():
    doc = load(OUT/"snapshot-completion.json")
    original = [load(OUT/"snapshots"/(k+".json"))for k in doc["included"]]
    a = sum((Counter(r["all"])for r in original),Counter())
    return dict(views=a["n"] + sum(q["summary"].get("noOwner",0)for q in original), n=a["n"], able=a["able"],
                tp=a["jointUnder"],pred=a["joint"],ref=a["checkedPress"])


def validate(data):
    selected = [q for q in data["older"] if q["selected"]]
    require({q["key"]:q["rev"] for q in selected}==BACKFILL and len(selected)==len(BACKFILL) and
            sum(q["joined"] for q in selected)==3162, "historical sample")
    require(data["added"]==totals(selected) and data["base"]==summary(), "unchanged results")
    return data


def collect():
    doc = load(OUT/TAG/"archive.json")
    require(doc["code"]==version(), "archive revision")
    return validate(doc)


def run():
    rev = version()
    previous = earlier()
    print([(q["key"],q["joined"],q.get("views")) for q in previous],flush=True)
    base = summary()
    added = totals([q for q in previous if q["selected"]])
    data = validate(dict(code=rev,earlierThan=EDITION, older=previous,base=base,added=added,**unpaired()))
    save(OUT/TAG/"archive.json",data)
    print(base,added,flush=True)


if __name__=="__main__":
    run()

