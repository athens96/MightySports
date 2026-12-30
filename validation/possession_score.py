"""Game-level evidence with distinct score, matching, conversion and assist denominators."""
from __future__ import annotations

from collections import Counter

from common import HERE, OUT, guard, load, save
import possession_match as pair
import probook_box as box
import probook_ledger as ledger
from probook_source import books, need

TAG = "possession-checks"
METHODS = (*pair.METHODS,"both")
PATHS = ("actor","both")
LATENCY = ("1","2","5","8","later")
KIND_NAMES = ("PassBall","HandOff","InboundPass")
POPULATIONS = ("all","dribble","direct")


def revision():
    return guard(TAG, [HERE/f for f in ("possession_score.py","possession_match.py",
                                         "PROBOOKS_PAIR.md","PROBOOKS_ORDER.md")])


def matches(row, method):
    if method == "both":
        return matches(row,"actor") & matches(row,"result")
    return set(map(tuple,row["pairs"][method]["fixed"]))


def score_links(row, key):
    fixed = matches(row,key)
    n = len(fixed)
    info = row["pairs"].get(key)
    result = Counter(clips=len(row["shots"]), reference=len(row["refs"]), links=n,
                     optimal=info["count"] if info else n, high=info["maximum"] if info else n)
    for i,j in fixed:
        shot, src = row["shots"][i],row["refs"][j]
        name = shot["who"] == src["who"]
        goal = shot["made"] == src["made"]
        kind = shot["kind"] == src["kind"]
        result.update(actor=int(name), unknown=int(shot["who"] is None), result=int(goal),
                      known=int(shot["made"] is not None), value=int(kind), all=int(goal and kind and name),
                      made=int(bool(shot["made"] and src["made"])))
    if key in ("actor","rotated"):
        need(n==result["actor"], "shooter leakage")
    if key == "result":
        need(n==result["result"]==result["value"], "result agreement")
    if key == "both":
        need(n==result["all"], "intersection")
    return result


def lane(delay):
    return next((str(t) for t in pair.DELAY if delay<=60*t),"later")


def credit(rows):
    """Rows are already paired on shooter and both scored. Never choose by official helper."""
    ans = Counter(goals=0, assisted=0, noOfficial=0, exact=0, wrong=0, uncredited=0, shown=0)
    for actual, candidate in rows:
        ans["goals"] += 1
        ans["assisted" if actual else "noOfficial"] += 1
        if candidate is not None:
            ans["shown"] += 1
            ans["exact" if candidate==actual else "wrong" if actual else "uncredited"] += 1
    need(ans["exact"]+ans["wrong"]+ans["uncredited"]==ans["shown"],"assist totals")
    return ans


def support(rows, k):
    correct, extra = [], []
    for raw,official in rows:
        b = raw["passInfo"]
        attempt = b["state"]=="candidate" and b["delay"]<=k*60
        correct.append((official["helper"], b["who"] if attempt else None))
        if attempt:
            extra.append((b["how"], b["dribble"]))
    result = credit(correct)
    for kind in KIND_NAMES:
        result[kind] = sum(s==kind for s,d in extra)
    result["dribble"] = sum(d for s,d in extra)
    return result


def accepted(row, method):
    pairs = [(row["shots"][i],row["refs"][j]) for i,j in sorted(matches(row,method))]
    return [(s,r) for s,r in pairs if s["made"] and r["made"]]


def assist_tests(row, method):
    linked = accepted(row, method)
    counts = Counter(dict.fromkeys(pair.OUTCOMES,0))
    counts.update(s["passInfo"]["state"] for s,r in linked)
    cuts = {str(k): support(linked,k) for k in pair.CUTS}
    detail = [(s["passInfo"],r["helper"]) for s,r in linked if s["passInfo"]["state"]=="candidate"]
    slices = {}
    for category in POPULATIONS:
        group = [(p,h) for p,h in detail if category=="all" or (category=="dribble")==p["dribble"]]
        slices[category] = {part:credit([(h,p["who"]) for p,h in group if lane(p["delay"])==part])
                            for part in LATENCY}
    types = {k:credit([(h,p["who"]) for p,h in detail if p["how"]==k and p["delay"]<=300])
             for k in KIND_NAMES}
    need(sum(v["goals"] for v in slices["all"].values())==counts["candidate"],"timing partition")
    for cut in pair.CUTS:
        for field in ("shown","exact","wrong","uncredited"):
            by_time = sum(slices["all"][str(t)][field] for t in pair.DELAY if t<=cut)
            need(by_time==cuts[str(cut)][field], "windows")
    return dict(gate=counts,cuts=cuts,times=slices,types=types)


def players(row, final, original):
    comparisons = {}
    for name,q in final["names"].items():
        v = final["players"][name]
        comparisons[name] = dict(name=name, team=q["team"], number=q["number"],
                                 fga=v["fga"], fgm=v["fgm"], pts=v["pts"], ast=v["ast"],
                                 actions=0, marked=0, made=0, pointSum=0, fixed=0,
                                 same=0, anchor=0, passes=0, credit=0)
    for shot in row["shots"]:
        if shot["who"] is None:
            continue
        v = comparisons[shot["who"]]
        v["actions"] += 1
        v["marked"] += int(shot["made"] is not None)
        v["made"] += int(bool(shot["made"]))
    for clip in original["clips"]:
        for e in clip["actions"]:
            if e["who"] and e["result"]=="made":
                comparisons[e["who"]]["pointSum"] += pair.labels.SHOTS[e["act"]]
    for i,j in matches(row,"actor"):
        s,r = row["shots"][i],row["refs"][j]
        q = comparisons[s["who"]]
        q["fixed"] += 1
        q["same"] += int(s["made"]==r["made"] and s["kind"]==r["kind"])
        if s["made"] and r["made"]:
            q["anchor"] += 1
            p = s["passInfo"]
            if p["state"]=="candidate" and p["delay"]<=300:
                sender = comparisons[p["who"]]
                sender["passes"] += 1
                sender["credit"] += int(r["helper"]==p["who"])
    return sorted(comparisons.values(),key=lambda x:(x["team"]=="away",-x["fga"],x["name"]))


def summary(row, book):
    g = book["final"]
    flag = g["teams"]
    original = row["tally"]
    a,b = (flag[s]["pts"] for s in box.SIDES)
    x,y = (original[s] for s in box.SIDES)
    tally = dict(games=1, officialHome=a, officialAway=b, publicHome=x, publicAway=y,
                 attempts=len(row["refs"]), made=sum(q["made"] for q in row["refs"]),
                 assisted=sum(q["helper"] is not None for q in row["refs"]),
                 total=a+b, visible=x+y, unassigned=original["hold"],
                 field=original["field"], free=original["free"],
                 officialFree=sum(r["ftm"] for r in flag.values()),
                 officialFT=sum(r["fta"] for r in flag.values()),
                 exact=int(a==x and b==y), sides=int(x==a)+int(y==b),
                 homeError=abs(x-a), awayError=abs(y-b),
                 winners=int((x-y)*(a-b)>0), tied=int(x==y))
    need(tally["total"]==sum(v["pts"]for v in g["players"].values()), "official points")
    need(tally["visible"]==tally["field"]+tally["free"],"annotation points")
    return tally


def game(meta, row, book, original):
    roster = players(row,book["final"],original)
    methods = {m:score_links(row,m) for m in METHODS}
    probes = {m:assist_tests(row,m) for m in PATHS}
    totals = summary(row,book)
    sums = {k:sum(v[k] for v in roster) for k in ("pts","pointSum","fixed","same","passes","credit")}
    need((sums["pts"],sums["pointSum"])==(totals["total"],totals["visible"]), "player sums")
    need((sums["fixed"],sums["same"])==(methods["actor"]["links"],methods["actor"]["all"]),"player hits")
    cut = probes["actor"]["cuts"]["5"]
    need((sums["passes"],sums["credit"])==(cut["shown"],cut["exact"]),"player credit")
    return dict(game=meta["id"], day=meta["local"], year=meta["local"][:4], video=row["video"],
                home=meta["home"], away=meta["away"], url=meta["url"], players=roster, totals=totals,
                league=book["summary"], counts=row["counts"], links=methods, help=probes)


def run():
    ref = ledger.read()
    study = pair.read()
    labels = pair.labels.read()
    data = [game(m,study[k],ref[k],labels[k]) for k,m in books().items()]
    print(box.sum_fields(item["totals"] for item in data))
    save(OUT / TAG / "all.json",dict(impl=revision(), source=pair.revision(), data=data))


def read():
    doc = load(OUT / TAG / "all.json")
    need(doc["impl"]==revision() and doc["source"]==pair.revision(), "possession version")
    need(len(doc["data"])==32, "possession results")
    return doc["data"]


if __name__=="__main__":
    run()
