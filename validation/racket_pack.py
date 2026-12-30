"""Coverage, preserved controls and explicit flags before joining the offline review."""
from __future__ import annotations

from collections import defaultdict

from common import load
import racket_views as views
import racket_pairs as pairs

TAG = pairs.TAG


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify(data,table):
    clips = data["clips"]
    require([v["key"] for v in clips] == list(table), "missing/duplicate videos")
    targets = set()
    lookup = {}
    for r in clips:
        uid = r["key"]
        lookup[uid] = r
        require(all(v==r[k] for k,v in table[uid].items()), "changed split "+uid)
        grid = pairs.offsets(r["n"],r["fps"])
        require(0<=r["used"]<=r["windows"]==len(grid) and 0<r["distinct"]<=r["n"], "window range "+uid)
        if len(grid):
            i = len(grid)//3
            targets.add((uid,"jpeg",i))
            if grid[i,-1]+1 < r["n"]:
                targets.add((uid,"next",i))
            if i+20 < len(grid):
                targets.add((uid,"later",i))
    for c in data["checks"]:
        key = c["key"],c["task"],c["start"]
        require(key in targets and c["mode"]==lookup[key[0]]["mode"], "unexpected control")
        targets.remove(key)
        require(c["usable"] == (c["coarse"] is not None) and
                (not c["hit"] or c["usable"] and c["error"]<=8 and c["coarse"]>=.60
                 and c["motion"] is not None and c["motion"]>=.75), "wrong screening status")
    require(not targets, "missing controls")
    fresh = pairs.base_tables(clips)
    ids = defaultdict(set)
    seen = set()
    for q in data["flags"]:
        a,b = q["a"],q["b"]
        require(a<b and (a,b) not in seen, "duplicate pair")
        seen.add((a,b))
        s,t = lookup[a],lookup[b]
        require((s["mode"],t["mode"])==(q["modeA"],q["modeB"]), "different modes")
        key = pairs.family(s["mode"],t["mode"])
        slot = fresh[key]
        same,near = q.get("shared",0)>0,q.get("alignments",0)>0
        require(same or near,"flag missing evidence")
        if same:
            n = q["longest"]
            require(n>0 and 0<q["shared"]<=min(s["distinct"],t["distinct"]) and
                    q["links"]>=max(n,q["shared"]) and 0<=q["left"]<=s["n"]-n and
                    0<=q["right"]<=t["n"]-n and q["identical"]==(n==s["n"]==t["n"]),"bad common frames")
        if near:
            require(0<=q["start"]<s["windows"] and 0<=q["end"]<t["windows"] and
                    .6<=q["coarse"]<=1 and .75<=q["motion"]<=1 and 0<=q["error"]<=8
                    and q["alignments"]<=s["used"]*t["used"],"bad alignment")
        slot["exact"] += int(same)
        slot["identical"] += int(q.get("identical",False))
        slot["similar"] += int(near)
        slot["flagged"] += 1
        slot["positive"] += q.get("alignments",0)
        ids[key].update([a,b])
    for r in data["groups"]:
        k = r["a"],r["b"]
        require(k in fresh,"duplicate or unknown group")
        slot = fresh.pop(k)
        for field in ("pairs","observed","windows","used","positive","flagged","exact","identical","similar"):
            require(r[field]==slot[field],"group mismatch "+field)
        require(0<=r["positive"]<=r["level"]<=r["coarse"]<=r["used"]<=r["windows"]
                and r["involved"]==len(ids[k]),"comparison funnel")
    require(not fresh, "missing group")
    return data


def collect():
    q = load(pairs.REPORT)
    require(q["seal"]==pairs.signature() and q["views"]==views.lock(), "unmatched comparison")
    return verify(q["data"],views.clips())


def table(data):
    """Per video, including those without any neighbour. Show each candidate from both ends."""
    rows = defaultdict(list)
    for q in data["flags"]:
        for own,other in (("a","b"),("b","a")):
            ia,ib = ("left","right") if own=="a" else ("right","left")
            ta,tb = ("start","end") if own=="a" else ("end","start")
            rows[q[own]].append(dict(peer=q[other],shared=q.get("shared",0),links=q.get("links",0),
                longest=q.get("longest",0),identical=q.get("identical",False),frame=q.get(ia),peerFrame=q.get(ib),
                matches=q.get("alignments",0),atDecisecond=q.get(ta),peerDecisecond=q.get(tb),
                coarse=q.get("coarse"),error=q.get("error"),motion=q.get("motion")))
    for c in data["clips"]:
        key = c["key"]
        entries = rows[key]
        for extra in entries or [dict(peer=None,shared=0,links=0,longest=0,identical=False,frame=None,peerFrame=None,
                                       matches=0,atDecisecond=None,peerDecisecond=None,coarse=None,error=None,motion=None)]:
            yield dict(key=key,mode=c["mode"],peers=len(entries),**extra)


def csv_files(data):
    return {"racket-sequences.csv":data["clips"],"racket-windows.csv":data["groups"],
            "racket-controls.csv":data["checks"],"racket-candidates.csv":list(table(data))}


if __name__=="__main__":
    d = collect()
    print({k:len(rows) for k,rows in csv_files(d).items()})
    for r in d["groups"]:
        print(r["a"],r["b"],r["pairs"],r["used"],r["exact"],r["similar"],r["flagged"])
    for name in pairs.CONTROLS:
        x = [c for c in d["checks"] if c["task"]==name]
        print(name,len(x),sum(q["usable"] for q in x),sum(q["hit"] for q in x))

