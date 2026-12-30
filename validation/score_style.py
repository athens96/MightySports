"""Sensitivity to camera visibility for all 18 tactical profiles on common clocks."""
from __future__ import annotations

from collections import Counter
from itertools import pairwise

from common import CACHE, OUT, file_hash, load, save
from feeds import games, source

TAG = "style-clock"
FIELDS = ("seconds", "seenOnlyLead", "seenTie", "allOnlyLead", "allTie",
          "kept", "other", "coLead", "tieLost", "noLead", "new", "noLeadBoth",
          "adjacent", "persists")
BANDS = ("0–5", "6–7", "8–9", "10", ">10")


def blank():
    return Counter(dict.fromkeys(FIELDS, 0))


def lead(row):
    return row[3][0] if len(row[3]) == 1 else None


def compare(left, right, following):
    a, b = lead(left), lead(right)
    q = Counter(seconds=1)
    if a:
        q["seenOnlyLead"] = 1
        if b:
            q["kept" if a == b else "other"] = 1
        elif not right[3]:
            q["noLead"] = 1
        else:
            q["coLead" if a in right[3] else "tieLost"] = 1
        if following is not None:
            q["adjacent"] = 1
            q["persists"] = int(a == lead(following))
    elif left[3]:
        q["seenTie"] = 1
    if b:
        q["allOnlyLead"] = 1
        q["new"] = int(not left[3])
    elif right[3]:
        q["allTie"] = 1
    elif not left[3]:
        q["noLeadBoth"] = 1
    return q


def check(q):
    if sum(q[k] for k in ("kept", "other", "coLead", "tieLost", "noLead")) != q["seenOnlyLead"]:
        raise ValueError("incomplete sensitivity table")
    if (q["kept"] + q["other"] + q["new"] > q["allOnlyLead"]
            or q["persists"] > q["adjacent"] or q["adjacent"] > q["seenOnlyLead"]):
        raise ValueError("invalid count")
    return q


def validate(doc):
    grid = doc["frames"]
    if not grid or any(a[1] >= b[1] or a[0] > b[0] for a, b in pairwise(grid)):
        raise ValueError("duplicate or unsorted times")
    menu = set(doc["menu"])
    for half, t, left, right in grid:
        if half not in (1, 2) or not isinstance(t, int) or left[1] != right[1]:
            raise ValueError("unpaired teams")
        for n, owner, score, ids in (left, right):
            if not 0 <= n <= 11 or set(ids)-menu or score not in ((3,4) if ids else (0,)):
                raise ValueError("invalid result")
            if sorted(set(ids)) != ids:
                raise ValueError("duplicate candidate")
    # Check both sides for the displayed leader set, score, visible count and owner.
    sample = [r for r in grid if r[1] % 60 == 17]
    attempts = 0
    issues = Counter(dict.fromkeys(("count", "owner", "score", "ids", "any"), 0))
    for a,b in zip(sample, doc["checks"], strict=True):
        if a[:2] != b[:2]:
            raise ValueError("noncausal check clock mismatch")
        for row, alt in zip(a[2:], b[2:], strict=True):
            attempts += 1
            issues["any"] += int(row != alt)
            for k,x,y in zip(("count", "owner", "score", "ids"), row, alt, strict=True):
                issues[k] += int(x != y)
    return dict(checked=attempts, **issues)


def band(n):
    return BANDS[0 if n < 6 else 1 if n < 8 else 2 if n < 10 else 3 if n == 10 else 4]


def score(key):
    a, b = (load(CACHE/TAG/f"{key}-{name}.json") for name in ("seen","all"))
    menu = a["menu"]
    if len(set(menu)) != 18 or menu != b["menu"] or not a["observed"] or b["observed"]:
        raise ValueError("invalid comparison arms")
    if a["key"] != key or b["key"] != key or any(a["version"][k] != b["version"][k] for k in a["version"] if k!="events"):
        raise ValueError("unpaired matches or code")
    if a["version"]["engine"] != file_hash(OUT/"coordinate-implementation.json"):
        raise ValueError("wrong engine version")
    history = dict(seen=validate(a), all=validate(b))
    by_style = {k: blank() for k in menu}
    by_band = {k: blank() for k in BANDS}
    by_strength = {str(k): blank() for k in (0,3,4)}
    same_carrier = blank()
    total = blank()
    transitions = Counter()
    for i,(left, right) in enumerate(zip(a["frames"],b["frames"],strict=True)):
        if left[:2] != right[:2]:
            raise ValueError("mismatched clocks")
        nxt = a["frames"][i+1] if i+1 < len(a["frames"]) else None
        if nxt and (left[0]!=nxt[0] or left[1]+1!=nxt[1]):
            nxt = None
        for side in (2,3):
            x,y = left[side],right[side]
            counts = compare(x,y,nxt[side] if nxt else None)
            by_band[band(x[0])].update(counts)
            by_strength[str(x[2])].update(counts)
            total.update(counts)
            if x[1] is not None and x[1] == y[1]:
                same_carrier.update(counts)
            if lead(x) and lead(y) and lead(x)!=lead(y):
                transitions[lead(x)+" "+lead(y)] += 1
            # Each name has its own column for unique leaders in each arm.
            # Counts of outcomes are conditional on this name alone in 'seen'.
            if lead(x):
                by_style[lead(x)].update({k:v for k,v in counts.items()
                    if k not in ("allOnlyLead", "allTie", "seconds", "new")})
            if lead(y):
                by_style[lead(y)]["allOnlyLead"] += 1
                by_style[lead(y)]["new"] += counts["new"]
    if total["seenOnlyLead"]!=sum(g["seenOnlyLead"] for g in by_style.values()) or sum(transitions.values())!=total["other"]:
        raise ValueError("style totals")
    for d in by_style.values():
        for k in ("seconds","seenTie","allTie","noLeadBoth"):
            del d[k]
    for q in [total,same_carrier,*by_band.values(),*by_strength.values()]:
        check(q)
    save(OUT/TAG/(key+".json"),dict(key=key,total=total,sameCarrier=same_carrier,
        byStyle=by_style,byBand=by_band,byStrength=by_strength,history=history,transitions=transitions))


def rows():
    files = sorted((OUT/TAG).glob("*.json"))
    if len(files)!=20:
        raise ValueError("incomplete live comparisons")
    docs = [load(p) for p in files]
    for d in docs:
        if tuple(d["byStyle"])!=tuple(docs[0]["byStyle"]):
            raise ValueError("inconsistent styles")
    return docs


def combine():
    records = rows()
    def summed(groups):
        q = Counter()
        for group in groups:
            q.update(group)
        return q
    all_rows = {k:{s:summed(d[k][s] for d in records) for s in records[0][k]}
                for k in ("byStyle","byBand","byStrength","history")}
    all_rows.update({k:summed(d[k] for d in records) for k in ("total","sameCarrier","transitions")})
    all_rows["games"] = [dict(key=d["key"],**d["total"]) for d in records]
    for k,v in all_rows["byStyle"].items():
        v["seenGames"] = sum(d["byStyle"][k]["seenOnlyLead"]>0 for d in records)
        v["allGames"] = sum(d["byStyle"][k]["allOnlyLead"]>0 for d in records)
    for key in ("seenOnlyLead","allOnlyLead","kept","other","new","adjacent","persists"):
        if sum(v[key] for v in all_rows["byStyle"].values())!=all_rows["total"][key]:
            raise ValueError("incorrect profile sum "+key)
    check(all_rows["total"])
    return all_rows


def csv_rows():
    for d in rows():
        for group in ("byStyle","byBand","byStrength"):
            for k,v in d[group].items():
                yield dict(match=d["key"],group=group,key=k,**v)
        yield dict(match=d["key"],group="sameCarrier",key="same",**d["sameCarrier"])
        yield dict(match=d["key"],group="all",key="all",**d["total"])


if __name__ == "__main__":
    for key in games():
        if source(key) == "skill":
            score(key)
    s = combine()
    for field in ("total","history","sameCarrier"):
        print(field,s[field])

