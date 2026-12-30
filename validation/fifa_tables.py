"""Read numeric evidence only. Cross-check page, team, and shirt identities before aggregation."""
from __future__ import annotations

from collections import Counter, defaultdict
import datetime
import re
import unicodedata

import fifa_extract as source
from fifa_extract import require, plain

MONTHS = {k.lower(): i for i, k in enumerate(
    "January February March April May June July August September October November December".split(), 1)}
STAGES = ("unopposed", "opposed", "progression", "final", "long", "transition", "counter",
          "set", "pressHigh", "pressMid", "pressLow", "blockHigh", "blockMid", "blockLow",
          "recovery", "transitionDef", "counterPress")
KPI = ("goals", "shots", "passes", "percent", "lines", "last", "receptions", "crosses",
       "carries", "pressures", "forced", "second")


def joined(row):
    return "".join(re.sub(r"\s+", "", s) for _, s in sorted(row))


def baselines(cells, low, high):
    lines = defaultdict(list)
    for x, y, t in cells:
        if low <= y < high:
            lines[round(y, 1)].append((x, t))
    return [(y, sorted(row)) for y, row in sorted(lines.items())]


def single(pages, key):
    require(key in pages and len(pages[key]) == 1, "missing " + key)
    return pages[key][0]


def read_name(cells, x0, x1, y0, y1):
    # A team label can wrap onto a second line with the same x coordinate.
    return plain("".join(t for x,y,t in sorted(cells,key=lambda q:(q[1],q[0]))
                         if y0<=y<=y1 and x0<x<x1))


def teams(cells):
    """Only the two team names above the key statistics table."""
    pair = [read_name(cells, a, b, 75, 112)
            for a,b in ((0,325), (615,960))]
    require(all(pair) and pair[0] != pair[1], ("team names", pair))
    return pair


def cover(cells):
    lines = [joined(r) for y,r in baselines(cells, 60, 485)]
    norm = [plain(s) for s in lines]
    dates = [m for s in norm if (m:=re.fullmatch(r"(\d{1,2})([a-z]+)(20\d\d)",s))]
    ids = [m for s in norm if (m:=re.search(r"match(\d{1,2})$",s))]
    require(len(dates)==len(ids)==1, ("page one", lines))
    d, month, yy = dates[0].groups()
    date = datetime.date(int(yy), MONTHS[month], int(d))
    return int(ids[0][1]), date.isoformat()


def team_totals(cells, side):
    result = {}
    for j,key in enumerate(KPI):
        baseline = 178+21*j
        row = [(x,t) for x,y,t in cells if abs(y-baseline)<2 and (x<280 if not side else x>690)]
        if key == "percent":
            continue
        s = joined(row)
        if key in ("shots", "passes", "pressures"):
            m = re.fullmatch(r"(\d+)\((\d+)\)", s)
            require(m, ("compound count", key, s))
            pair = dict(shots="target", passes="complete", pressures="direct")
            result[key], result[pair[key]] = map(int,m.groups())
        else:
            require(s.isdigit(), ("team summary", key,s))
            result[key] = int(s)
    return result


def phases(cells):
    result = [{}, {}]
    for j,k in enumerate(STAGES):
        base = (135.75+21*j) if j<8 else (351.75+21*(j-8))
        row = [(x,t) for x,y,t in cells if abs(y-base)<2]
        for a,(left,right) in enumerate(((0,404), (548,961))):
            s = joined([(x,t)for x,t in row if left<=x<right])
            v = re.fullmatch(r"(\d{1,2}|100)%",s)
            require(v, ("phase",k,a,s))
            result[a][k] = int(v[1])
    return result


def distances(cells):
    points = []
    for x,y,t in cells:
        if 135 < y < 494 and 35 < x < 940:
            value = re.fullmatch(r"(\d{1,3})m?", plain(t))
            if value:
                points.append((x,y,int(value[1])))
    result = []
    for center in (191,476,762):
        selected = sorted(p for p in points if abs(p[0]-center)<137)
        if not selected:
            result.append(None)
            continue
        require(len(selected)==3, ("shape elements", center, selected))
        (x,y,length),(a,b,width),(s,t,height) = selected
        require(x < center-25 and abs(a-center)<19 and s > center+25
                and 0 < length <= 105 and 0 < width <= 68 and 0 <= height <= 105,
                ("shape dimensions", center, selected))
        result.append(dict(width=width, length=length, height=height))
    return result


def numbers(row, middle, width=18):
    s = joined([(x,t)for x,t in row if abs(x-middle)<=width])
    require(not s or (s.isdigit() and len(s)<=3), ("invalid player cell",middle,s))
    return int(s or 0)


def headings(cells, word):
    """Match a header across fragmented glyphs. Names are never used as anchors."""
    out=[]
    for y,row in baselines(cells,80,120):
        words = "".join(plain(t) for x,t in row)
        positions = [x for x,t in row for _ in plain(t)]
        for m in re.finditer(word, words):
            out.append(positions[m.start()])
    return out


def player_reader(cells, kind):
    if kind=="off":
        direct = headings(cells,"(?<!in)direct")
        indirect = headings(cells,"indirect")
        require(len(direct)==1 and len(indirect)==1, ("pressure headings",direct,indirect))
        at, other = direct[0]+10, indirect[0]+13
        require(40 < other-at < 66, ("pressure columns",at,other))
        return lambda row:dict(direct=numbers(row,at),indirect=numbers(row,other))
    if kind=="ball":
        headings_pass = headings(cells,"passes")
        require(len(headings_pass)==2, ("pass columns",headings_pass))
        a,b = headings_pass
        require(38<b-a<61,("pass column spacing",b-a))
        # Use the first column and the fixed right edge of the last column.
        first = a+10
        loc = lambda i:first+(919-first)*i/13
        fields = {0:"passes",1:"complete",3:"switch",4:"crosses",5:"crossMade",
                  6:"attempt",7:"lines",9:"carries",12:"shots",13:"goals"}
        return lambda row:{k:numbers(row,loc(i),21)for i,k in fields.items()}
    if kind=="offer":
        titles = headings(cells,"totaloffers")
        require(len(titles)==1, ("offer columns",titles))
        start=titles[0]+19
        fields = ("offers","front","between","outIn","inOut","behind","standing","served")
        return lambda row:{k:numbers(row,start+(896-start)*i/7,32)for i,k in enumerate(fields)}
    if kind=="lines":
        def extract(row):
            # Explicit zeros are printed in this table, unlike individual summaries.
            raw=[joined([(x,t)])for x,t in row if x>=132 and re.fullmatch(r"\s*(?:\d\s*)+%?",t)]
            require(len(raw)==18, ("line count columns",len(raw),raw))
            digits = [int(t.rstrip("%")) for t in raw]
            return dict(attempt=digits[0],lines=digits[1],byUnit=sum(digits[3:12]),
                        through=digits[12],around=digits[13],over=digits[14],
                        passBreak=digits[15],crossBreak=digits[16],carryBreak=digits[17])
        return extract
    raise ValueError(kind)


def participants(cells, kind):
    read = player_reader(cells,kind)
    result = {}
    for y,r in baselines(cells,115,535):
        number = joined([(x,t) for x,t in r if 12<x<36])
        if not number.isdigit():
            continue
        no = int(number)
        require(1<=no<=26 and no not in result, ("shirt",kind,y,number))
        require(any(36<=x<100 and not t.isdigit() for x,t in r),("missing player name",number))
        result[no] = read(r)
    require(11<=len(result)<=18, ("player rows",kind,len(result)))
    return result


def team_pages(pages, side):
    a = {k:participants(pages[k][side], k) for k in ("lines","ball","offer","off")}
    require(set(a["lines"])==set(a["ball"])==set(a["off"]) and set(a["offer"])<=set(a["ball"]),
            ("different shirt lists", {k:sorted(q)for k,q in a.items()}))
    roster=[]
    checks = Counter()
    for shirt,r in a["ball"].items():
        line = a["lines"][shirt]
        offer = a["offer"].get(shirt)
        checks["absentOffer"] += int(offer is None)
        pressure = a["off"][shirt]
        checks["lineAttempt"] += int(r["attempt"]!=line["attempt"])
        checks["lineSuccess"] += int(r["lines"]!=line["lines"])
        checks["lineType"] += int(line["attempt"]!=sum(line[k]for k in ("passBreak","crossBreak","carryBreak")))
        checks["lineDirection"] += int(line["attempt"]!=sum(line[k]for k in ("through","around","over")))
        checks["unit"] += int(line["attempt"]!=line["byUnit"])
        checks["offerMovement"] += int(offer is not None and offer["offers"]!=sum(offer[k]for k in
                            ("front","between","outIn","inOut","behind","standing")))
        checks["ranges"] += int(not (r["passes"]>=r["complete"] and line["attempt"]>=line["lines"]
                                     and r["crosses"]>=r["crossMade"] and (not offer or offer["offers"]>=offer["served"])))
        roster.append(dict(shirt=shirt,**{**r,**line,**pressure,**(offer or {})},
                           pressures=pressure["direct"]+pressure["indirect"]))
    totals = team_totals(single(pages,"team"),side)
    common=("goals","shots","passes","complete","lines","crosses","carries","pressures","direct")
    differences={k:sum(p[k]for p in roster)-totals[k]for k in common}
    return dict(totals=totals,players=roster,checks=dict(checks),differences=differences,
                attack=distances(pages["in"][side]), defence=distances(pages["out"][side]))


def parse(doc):
    pages = defaultdict(list)
    for page in doc["pages"].values():
        pages[page["kind"]].append(page["cells"])
    match, date=cover(single(pages,"cover"))
    clubs=teams(single(pages,"team"))
    stages=phases(single(pages,"phase"))
    for k in ("in","out","ball","off","offer","lines"):
        require(len(pages[k])==2, ("two teams",k))
    return dict(no=match,date=date,teams=[dict(label=clubs[i],phases=stages[i],**team_pages(pages,i))
                for i in (0,1)])

