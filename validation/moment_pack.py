"""Derived indicators only. Preserve all registered changes, including empty windows."""
from __future__ import annotations

from collections import defaultdict, Counter

from common import OUT, load
from moment_source import require
import moment_source as src
import moment_score as mx
import moment_quality as quality
import moment_archive as archive
import moment_alarm as trial
import moment_hits as link

TAG = mx.TAG


def sample_rows(raw, changes, runs, indexes):
    """Rows are derived predictions and player counts, no player positions or identities."""
    for j, q in enumerate(changes):
        team = q["team"]
        start, mark = q["ms"], q["id"]
        q["start"] = raw["initial"][team]
        q["trace"] = []
        for i, e in enumerate(raw["rows"]):
            delta = e["ms"] - start
            if e["period"] != q["period"] or delta < -60000 or delta > link.LIMIT:
                continue
            role = int(e["team"] != team)
            release = [e["id"], delta, role, e["counts"][role], e["truth"][role]]
            for a in mx.ARMS:
                run = runs[a]
                sig = run["signals"][team][i]
                event, _, _, who, first, best, active, margin, votes, support = sig
                posted = run["board"][team][i]
                require(event == e["id"] and who == role and e["id"] != mark, "sample identity")
                before = run["board"][team][i-1] if i else q["start"]
                call = indexes[a].get((team, event))
                require((posted != before) == (call is not None), "each change requires an alert")
                matched = sum(bit for bit, key in [(1,"time"), (2,"target"), (4,"both")]
                              if call and call[key+"_ref"] == mark)
                release.append([first, best, posted, int(active), support, margin, votes,
                                int(call is not None), matched])
            q["trace"].append(release)
        samples = [e for e in q["trace"] if e[0] > mark]
        for k, a in enumerate(mx.ARMS, start=5):
            z = q[a]
            require(len(samples) == z["views"] and sum(e[k][3] for e in samples) == z["active"],
                    "eligible snapshots")
            for bit, field in [(1,"time"),(2,"target"),(4,"both")]:
                require(sum(bool(e[k][8] & bit) for e in samples) == z[field], "paired alert index")
            require(sum(e[k][0] == q["after"] for e in samples) == z["appeared"] and
                    sum(e[k][1] == q["after"] for e in samples) == z["supported"] and
                    sum(e[k][2] == q["after"] for e in samples) == z["matches"], "display trajectory")


def index_calls(key, sector, arm, run, changes):
    links = {k:{j:(changes[i]["id"], delay) for i,j,delay in link.pair(changes, run["alerts"], k)}
             for k in link.LEVELS}
    out = {}
    for j, alert in enumerate(run["alerts"]):
        r = dict(key=key, sector=sector, arm=arm, cut=run["cut"], **alert)
        for k, by_call in links.items():
            r[k+"_ref"], r[k+"_delay_ms"] = by_call.get(j,(None,None))
        out[alert["team"], alert["id"]] = r
    require(len(out) == run["score"]["pred"], "unique team alert")
    return out


def collect():
    d = quality.split_groups(mx.collect(),load(OUT/quality.TAG/"quality.json"))
    games = load(OUT/TAG/"matches.json")
    require(games["code"]==d["code"] and len(games["games"]) == d["groups"]["all"]["matches"], "edition")
    d["archive"] = archive.collect()
    d["games"], d["alerts"] = [], []
    by_game = defaultdict(list)
    for q in d["changes"]:
        by_game[q["key"]].append(q)
    rev, base = trial.version(), src.version()
    settings = {g:trial.settings(g,rev) for g in mx.SECTORS}
    for g in games["games"]:
        key, sector = g["key"], g["sector"]
        group = {k:g[k] for k in ("key","sector","league","counts","recorded")}
        group["results"] = {k:{**v["scopes"]["all"],
                          **{x:y for x,y in v["alarms"].items() if x!="delay"}} for k,v in g["arms"].items()}
        d["games"].append(group)
        raw = src.read(key,base)
        changes = by_game.pop(key,[])
        require([r["id"] for r in changes] == [r["id"] for r in raw["shifts"] if r["before"]!=r["after"]],
                "registered shifts")
        runs = {a:trial.read(key,a,settings[sector][a],len(raw["rows"])) for a in mx.ARMS}
        indexes = {a:index_calls(key,sector,a,runs[a],changes) for a in mx.ARMS}
        for a in mx.ARMS:
            d["alerts"].extend(indexes[a].values())
        sample_rows(raw, changes, runs, indexes)
    require(not by_game and len(d["alerts"]) == sum(d["groups"]["all"][a]["alarms"]["pred"] for a in mx.ARMS),
            "complete games and alerts")
    return d


def csv_files(d):
    change = []
    for q in d["changes"]:
        r = {k:v for k,v in q.items() if k not in (*mx.ARMS,"trace")}
        for a in mx.ARMS:
            r.update({a+"_"+k:v for k,v in q[a].items()})
        change.append(r)
    games = []
    for g in d["games"]:
        for a,s in g["results"].items():
            r = dict(game=g["key"], group=g["sector"], competition=g["league"], arm=a, **s)
            for field in ("plain","views","missing","shifts","changes"):
                r[field] = g["counts"].get(field,0)
            for field in ("same","sameRoles","sameSwap","change","changeRoles","changeSwap"):
                r[field] = g["recorded"].get(field,0)
            games.append(r)
    older = []
    for r in d["archive"]["older"]:
        row = {k:r[k] for k in ("key","rev","frames","linked","plain","joined","selected")}
        row["views"] = r.get("views")
        for k in ("n","able","tp","pred","ref"):
            row["pressure_"+k] = r.get("pressure",{}).get(k)
        for role in ("attack","defence"):
            for k in ("ranked","top","three"):
                row[role+"_"+k] = r.get(role,{}).get(k)
        older.append(row)
    grid = [dict(test=group, arm=a, tune=r["calibrated"], selected=int(r["cut"]==v["cut"]), **v)
            for group,arms in d["policies"].items() for a,r in arms.items() for v in r["settings"]]
    return {"moment-games.csv":games,"moment-changes.csv":change,"moment-thresholds.csv":grid,
            "moment-quality.csv":d["quality"],"moment-archive.csv":older,"moment-alerts.csv":d["alerts"]}


if __name__=="__main__":
    from common import ROOT, save
    data = collect()
    save(ROOT/"moments-check.json",data)
    print({k:len(v)for k,v in csv_files(data).items()})
    print("Pass observations across all windows, overlaps allowed",sum(len(q["trace"]) for q in data["changes"]))

