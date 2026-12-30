"""Read individual NBA scorer reports and reconcile all 8 views with the timed plays."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime
import re
import unicodedata

from common import CACHE, HERE, OUT, guard, load, save
import probook_source as source
from probook_source import need


TAG = "probooks-box"
FIELDS = ("fgm", "fga", "threes", "threeAttempts", "ftm", "fta", "off", "def", "reb", "ast", "pf", "stl",
          "turn", "blk", "margin", "pts")
SHOT_FIELDS = ("fgm", "fga", "threes", "threeAttempts", "ftm", "fta", "ast", "pts")
SIDES = ("home", "away")
PERIODS = ((1,2,3,4), (1,), (2,), (1,2), (3,), (1,2,3), (4,), (3,4))
SIDES_FULL = dict(
    ATL="Atlanta Hawks", BOS="Boston Celtics", CHA="Charlotte Hornets", DAL="Dallas Mavericks",
    DEN="Denver Nuggets", DET="Detroit Pistons", GSW="Golden State Warriors", HOU="Houston Rockets",
    IND="Indiana Pacers", LAC="LA Clippers", LAL="Los Angeles Lakers", MEM="Memphis Grizzlies",
    MIL="Milwaukee Bucks", MIN="Minnesota Timberwolves", NOP="New Orleans Pelicans", NYK="New York Knicks",
    OKC="Oklahoma City Thunder", ORL="Orlando Magic", PHI="Philadelphia 76ers", PHX="Phoenix Suns",
    POR="Portland Trail Blazers", SAC="Sacramento Kings", SAS="San Antonio Spurs", UTA="Utah Jazz",
    WAS="Washington Wizards",
)


def revision():
    return guard(TAG, [HERE/k for k in ("probook_source.py", "probook_box.py", "PROBOOKS.md")])


def norm(name):
    raw = unicodedata.normalize("NFKD", name.upper()).encode("ascii","ignore").decode()
    return re.sub(r"[^A-Z0-9]", "", raw)


def short(name):
    a, b = name.split(" ", 1)
    return norm(a[0]+b)


def sum_fields(rows):
    result = Counter()
    for row in rows:
        result.update(row)
    return dict(result)


def statline(values):
    need(len(values)==16, "length of score line")
    q = dict(zip(FIELDS, map(int,values), strict=True))
    need(q["reb"]==q["off"]+q["def"] and q["pts"]==2*q["fgm"]+q["threes"]+q["ftm"], "points and rebounds")
    need(q["fgm"] <= q["fga"] and q["threes"] <= q["fgm"] and q["ftm"] <= q["fta"]
         and q["threes"] <= q["threeAttempts"] <= q["fga"], "shots")
    return q


def box(page, meta, view):
    lines = page["lines"]
    need("OFFICIAL SCORER" in lines[0], "box heading")
    day = datetime.strptime(meta["local"], "%Y%m%d")
    # Official report dates and the independently matched file name must agree.
    need(f"{day.strftime('%A, %B')} {day.day}, {day.year} " in lines[2], (meta["id"],lines[2]))
    team = None
    totals, names, tables = {}, {}, {k:{} for k in SIDES}
    for row in page["rows"]:
        fields = [s for x,s in row["fields"]]
        first = fields[0]
        if first.startswith(("VISITOR:", "HOME:")):
            team = "away" if first.startswith("VISITOR:") else "home"
            title = first.split(":",1)[1].strip() or fields[1]
            need(title.upper() == SIDES_FULL[meta[team]].upper(),("club",title,meta["id"]))
            continue
        if not team:
            continue
        if re.fullmatch(r"\d+:\d\d",first):
            need(first == str(60 * len(PERIODS[view]))+":00" and team not in totals,"duration")
            totals[team] = statline(fields[1:])
            team = None
        elif first.isdigit():
            if len(fields)==3:
                need(fields[2].startswith(("DND","NWT","DNP")), "inactive player")
                continue
            need(len(fields) in (19,20) and re.fullmatch(r"\d\d:\d\d",fields[-17]),"player minutes")
            name = fields[1]
            need(name not in names, ("duplicate player",name))
            names[name] = dict(team=team, number=first)
            tables[team][name] = statline(fields[-16:])
    for team, other in [SIDES, SIDES[::-1]]:
        pts = totals[team]["pts"]
        margin = pts - totals[other]["pts"]
        need(margin == totals[team]["margin"], "team differential")
        sums = sum_fields(tables[team].values())
        for key in FIELDS:
            expected = 5*margin if key == "margin" else totals[team][key]
            need(sums[key] == expected,(meta["id"],team,view,key,sums[key],expected))
    return dict(teams=totals, names=names, players={**tables["home"], **tables["away"]})


def cross_views(pages, meta):
    parts = [box(pages[i], meta, i) for i in range(8)]
    quarters = {q:parts[j] for q,j in enumerate((1,2,4,6),1)}
    for view, seq in zip(parts, PERIODS, strict=True):
        for key in ("teams", "players"):
            for name, scores in view[key].items():
                summed = sum_fields(quarters[q][key].get(name, {}) for q in seq)
                need(all(summed.get(k,0)==n for k,n in scores.items()), (meta["id"],name,seq,scores,summed))
        need(all(parts[0]["names"].get(name)==info for name,info in view["names"].items()),"roster")
    return parts[0], quarters


def rows(pages):
    quarter = 0
    for j, p in enumerate(pages,1):
        if not p["lines"][0].endswith("PLAY-BY-PLAY"):
            continue
        header = re.fullmatch(r"([1234])\w\w QUARTER",p["lines"][1].strip())
        if header:
            q = int(header[1])
            need(q in {quarter,quarter+1}, "quarter order")
            quarter = q
        for row in p["rows"]:
            mark = row["fields"][0][1]
            tick = re.fullmatch(r"(\d\d)?:(\d\d)(?:\.(\d))?",mark)
            if not tick:
                continue
            clock = 600*int(tick[1] or 0) + 10*int(tick[2]) + int(tick[3] or 0)
            need(1 <= quarter <= 4 and 0 <= clock <= 7200, "play clock")
            # Wrapped shots can place both lines 7 units on either side of the clock.
            inline = [cell for w in p["rows"] if abs(w["y"]-row["y"]) <= 8 for cell in w["fields"]]
            score = dict(inline).get(450)
            home = " ".join(s for x,s in inline if 65 <= x < 410)
            away = " ".join(s for x,s in inline if x>560)
            yield quarter, j, clock, score, (home,away)


def increments(last, value):
    if value is None:
        return last, (0,0)
    now = tuple(map(int, value.split("-")))
    points = tuple(a-b for a,b in zip(now,last,strict=True))
    need(all(x in (0,1,2,3) for x in points) and points[0]*points[1]==0,"score increments")
    return now, points


def shot_text(txt, gain):
    need(txt.startswith("MISS ") == (not gain),("shot result",txt,gain))
    payload = txt.removeprefix("MISS ")
    field = "Free Throw" not in payload
    kind = 1 if not field else 3 if "3PT" in payload else 2
    need(not gain or kind==gain, ("shot value",payload))
    player = norm(payload.split()[0])
    assister = re.search(r"\(([^()]*)\)$",payload)
    need("(" not in payload or (assister and field and gain), ("helper", payload))
    return dict(short=player, made=bool(gain), kind=kind,
                helperShort=norm(assister[1]) if assister else None)


def plays(pages, final, quarters):
    last = (0,0)
    ledger = []
    grouped = defaultdict(Counter)
    check = Counter()
    for quarter, page, t, score, cols in rows(pages):
        check["ticks"] += 1
        last, gained = increments(last, score)
        check["scoreRepeat"] += int(score is not None and not any(gained))
        for side, text, gain in zip(SIDES, cols, gained, strict=True):
            if not gain and not text.startswith("MISS "):
                continue
            data = shot_text(text,gain)
            shooter, helper = data["short"], data["helperShort"]
            on = quarters[quarter]["names"]
            def actors(tag):
                return sorted(n for n,row in on.items() if row["team"]==side and short(n)==tag)
            who = actors(shooter)
            to = actors(helper) if helper else []
            need(who and (not helper or to), ("missing actor",quarter,side,t,data))
            check["shooterTies"] += int(len(who)>1)
            check["helperTies"] += int(len(to)>1)
            own = grouped[quarter,side,shooter]
            own["pts"] += gain
            if data["kind"] == 1:
                own.update(fta=1,ftm=int(gain>0))
            else:
                own.update(fga=1,fgm=int(gain>0),threeAttempts=int(data["kind"]==3),threes=int(gain==3))
                if helper:
                    grouped[quarter,side,helper]["ast"] += 1
            ledger.append(dict(period=quarter, page=page, clock=t, team=side,
                               names=who, assists=to, **data))
    official = defaultdict(Counter)
    for q, table in quarters.items():
        for name, line in table["players"].items():
            official[q,table["names"][name]["team"],short(name)].update({k:line[k] for k in SHOT_FIELDS})
    for key in set(official) | set(grouped):
        need(official[key]==grouped[key],("quarter line",key,official[key],grouped[key]))
    need(tuple(final["teams"][s]["pts"] for s in SIDES)==last, "final result")
    check["attempts"] = len(ledger)
    check["players"] = len(final["players"])
    check["quarterPlayers"] = sum(len(a["players"]) for a in quarters.values())
    check["timeReversals"] = sum(a["period"]==b["period"] and b["clock"]>a["clock"]
                                 for a,b in zip(ledger,ledger[1:]))
    return ledger,dict(check)


def read_one(pages, meta):
    final, quarters = cross_views(pages, meta)
    log, info = plays(pages, final, quarters)
    return dict(final=final, log=log, counts=info)


def assembled(data):
    sums = sum_fields(v["counts"] for v in data.values())
    totals = sum_fields(q for v in data.values() for q in v["final"]["teams"].values())
    return dict(games=len(data), **sums, **totals)


def run():
    stamp, prior = revision(), source.revision()
    data = {}
    for game, meta in source.books().items():
        data[game] = read_one(source.read(meta,prior), meta)
    summary = assembled(data)
    save(CACHE/TAG/"timed.json", dict(stamp=stamp, prior=prior, data=data))
    save(OUT/TAG/"summary.json", summary)
    print(summary)


def read():
    stored = load(CACHE/TAG/"timed.json")
    need(stored["stamp"]==revision() and stored["prior"]==source.revision(), "box guard")
    need(assembled(stored["data"])==load(OUT/TAG/"summary.json"),"box summary")
    return stored["data"]


if __name__ == "__main__":
    run()
