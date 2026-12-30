"""Link events only if every maximum order-preserving alignment contains the pair."""
from __future__ import annotations

from collections import Counter
from itertools import groupby, permutations, product

from common import CACHE, HERE, OUT, guard, load, save
import possession_labels as labels
import probook_ledger as ledger
from probook_source import need

TAG = "possession-match"
CUTS = (2,5,8)
DELAY = (1,2,5,8)
METHODS = ("actor","result","rotated")
OUTCOMES = ("none","failed","otherTouch","unresolved","wrongTeam","clock","after","candidate")


def revision():
    return guard(TAG,[HERE/name for name in ("possession_match.py", "possession_labels.py", "probook_ledger.py",
                                               "PROBOOKS_PAIR.md", "PROBOOKS_ORDER.md")])


def prefix(a, b):
    rows = [[0]*(len(b)+1)]
    for x in a:
        prev = rows[-1]
        here = [0]
        for j,y in enumerate(b):
            if x is not None and x == y:
                here.append(prev[j]+1)
            else:
                here.append(max(prev[j+1],here[j]))
        rows.append(here)
    return rows


def mandatory(a, b):
    """An admissible edge can occur at just one rank on any longest alignment.

    All longest alignments have one edge at that rank. It is forced iff the set
    of edges capable of that rank is a singleton.
    """
    forward = prefix(a,b)
    backward = prefix(a[::-1],b[::-1])
    n = forward[-1][-1]
    edges = [[] for _ in range(n)]
    for i,x in enumerate(a):
        if x is None:
            continue
        for j,y in enumerate(b):
            if x != y:
                continue
            before = forward[i][j]
            after = backward[len(a)-i-1][len(b)-j-1]
            if before + after + 1 == n:
                edges[before].append((i,j))
    need(all(edges), "empty optimal rank")
    return n, {row[0] for row in edges if len(row)==1}


def sequences(clips):
    groups = [list(items) for _,items in groupby(clips, key=lambda c:c["index"])]
    need(sum(len(v)>1 for v in groups)<=1 and all(len(v)<=2 for v in groups), "unexpected duplicate pattern")
    for option in product(*(permutations(items) for items in groups)):
        yield [row for group in option for row in group]


def event_token(row, method):
    if method=="result":
        return (row["kind"],row["made"]) if row["made"] is not None else None
    return row["who"]


def compare(clips, shots, actual, method):
    truth = [event_token(e,method) for e in actual]
    sizes = []
    forced = None
    for order in sequences(clips):
        if method=="rotated":
            at = len(order)//2
            order = order[at:]+order[:at]
        rows = [idx for c in order for idx in c["shots"]]
        need(set(rows)==set(range(len(shots))) and len(rows)==len(shots), "clip duplication")
        n, fixed = mandatory([event_token(shots[i],method) for i in rows], truth)
        pairs = {(rows[i],j) for i,j in fixed}
        forced = pairs if forced is None else forced & pairs
        sizes.append(n)
    return dict(count=min(sizes), maximum=max(sizes), fixed=sorted(forced))


def last_pass(actions, idx, roster):
    """Accept only the most recent pass. Do not search for a better earlier match."""
    shooter = actions[idx]
    k = next((i for i in range(idx-1,-1,-1) if actions[i]["act"] in labels.PASSES),None)
    if k is None:
        return dict(state="none")
    pass_row = actions[k]
    if pass_row["result"]!="success":
        return dict(state="failed")
    span = actions[k:idx+1]
    middle = span[1:-1]
    if any(e["act"] not in {"Hold","Dribble"} for e in middle):
        return dict(state="otherTouch")
    if any(e["who"] is None for e in span):
        return dict(state="unresolved")
    target, helper = shooter["who"], pass_row["who"]
    if any(e["who"]!=target for e in middle):
        return dict(state="otherTouch")
    if target == helper or roster[target]["team"] != roster[helper]["team"]:
        return dict(state="wrongTeam")
    if (any(e["start"] is None or e["end"] is None or e["end"]<e["start"] for e in span)
            or any(b["start"]<a["start"] for a,b in zip(span,span[1:]))):
        return dict(state="clock")
    delay = shooter["start"]-pass_row["end"]
    if delay < 0:
        return dict(state="after")
    return dict(state="candidate", who=helper, delay=delay, dribble=any(e["act"]=="Dribble" for e in middle),
                how=pass_row["act"])


def observations(sets, roster):
    clips, shots = [], []
    tally = Counter(home=0,away=0,field=0,free=0,hold=0)
    for clip in sets:
        header = dict(index=clip["index"],shots=[])
        actions = clip["actions"]
        for i, e in enumerate(actions):
            kind = labels.SHOTS.get(e["act"])
            if not kind:
                continue
            made = labels.RESULTS.get(e["result"])
            if kind != 1:
                header["shots"].append(len(shots))
                shots.append(dict(kind=kind, who=e["who"], made=made, passInfo=last_pass(actions,i,roster),
                                  method=e["act"], clip=clip["order"]))
            if not made:
                continue
            if e["who"] is None:
                tally["hold"] += kind
            else:
                tally[roster[e["who"]]["team"]] += kind
                tally["free" if kind==1 else "field"] += kind
        clips.append(header)
    return clips, shots, tally


def match(desc, record):
    clips, shots, points = observations(desc["clips"], record["final"]["names"])
    actual = [q for q in record["log"] if q["kind"]!=1]
    plans = {m:compare(clips,shots,actual,m) for m in METHODS}
    return dict(video=desc["video"], counts=desc["counts"], tally=points, refs=actual, shots=shots, pairs=plans)


def run():
    labels_by_game, games = labels.read(), ledger.read()
    results = {}
    head = dict(impl=revision(), labels=labels.version(), ledger=ledger.revision())
    for k,rec in games.items():
        value = match(labels_by_game[k],rec)
        results[k] = value
        print(k,len(value["shots"]),len(value["refs"]),*(len(value["pairs"][m]["fixed"])for m in METHODS),flush=True)
    save(CACHE/TAG/"pairs.json", dict(head=head, games=results))
    save(OUT/TAG/"source.json", dict(head=head, count=len(results)))


def read():
    m = load(CACHE/TAG/"pairs.json")
    need(m["head"]==dict(impl=revision(), labels=labels.version(), ledger=ledger.revision()),"link guards")
    need(len(m["games"])==32, "link scope")
    return m["games"]


if __name__ == "__main__":
    run()
