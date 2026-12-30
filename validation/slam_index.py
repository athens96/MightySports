"""Crosswalk four tennis sources using names, edition and competition only."""
from __future__ import annotations

from collections import Counter, defaultdict
import csv
from hashlib import sha256
import re
from unicodedata import normalize

from common import CACHE, OUT, HERE, RAW, file_hash, guard, save, load

TAG="slam-index"
BASE=CACHE/TAG
LIST=BASE/"index.json"
TOP=RAW/"slam"
BEATS=TOP/"slam_pointbypoint"
CHART=RAW/"matchcharts"
HAWK=RAW/"hawkeye"
EDITIONS=(("2019","frenchopen"),("2020","ausopen"),("2020","frenchopen"),("2021","ausopen"),("2021","frenchopen"))
ROUNDS=("","R128","R64","R32","R16","QF","SF","F")
BOTH=("atp","wta")
NAMES=dict(aramosvinolas="aramos",ariske="ariskeamritraj",dgavrilova="dsaville",kkozlova="kbaindl",
           vkuzmova="vhruncakova",ssanders="shunter",mcosorioserrano="cosorio")
SINGLES=("Men's Singles","Women's Singles")
SOURCES=("slam","hawkeye","matchcharts")


def signature():
    sig=guard(TAG,[HERE/"slam_index.py",HERE/"SLAM.md"])
    inputs={}
    for source in SOURCES:
        catalogue=load(OUT/(source+"-inputs.json"))
        paths={p.relative_to(RAW).as_posix()for p in (RAW/source).rglob("*") if p.is_file()}
        if paths!=catalogue.keys():
            raise ValueError("unlisted tennis input in "+source)
        dig=sha256()
        for f in sorted(paths):
            dig.update((f+" "+file_hash(RAW/f)+"\n").encode())
        inputs[source]=dig.hexdigest()
    return dict(code=sig,inputs=inputs)


def clean(value):
    return re.sub("[^a-z]","",normalize("NFKD",value).lower())


def reduced(s):
    # Abbreviations use a full stop in one source and a space in another.
    if "."not in s:
        s=s.replace(" ",".",1)
    if "."not in s:
        raise ValueError("unknown abbreviation")
    initials,surname=s.split(".",1)
    if not clean(initials) or not clean(surname):
        raise ValueError("missing name")
    return clean(initials)[0]+clean(surname)


def alias(s):
    return NAMES[clean(s)] if clean(s)in NAMES else reduced(s)


def fits(short,long):
    full=clean(long)
    return bool(full)and len(short)>1 and full.startswith(short[0])and full.endswith(short[1:])


def unique(index,edition,first,second):
    options=[]
    for key,order in index[edition]:
        for side in (0,1):
            if fits(first,order[side])and fits(second,order[1-side]):
                options.append((key,side))
    if len(options)>1:
        raise ValueError("ambiguous pair")
    return options[0]if options else None


def rows(path,*,defer_check=False):
    with path.open(encoding="utf-8-sig",newline="")as handle:
        for row in csv.DictReader(handle):
            if not defer_check and (None in row or None in row.values()):
                raise ValueError("invalid CSV layout "+path.name)
            yield row


def runs():
    result={}
    for r in rows(HAWK/"misc/catalogue_all_matches_available.csv"):
        k=r["match_id"]
        if k in result or not re.fullmatch(r"(atp|wta)_(australian_open|roland_garros)_20(19|20|21)[A-Z]{2}[0-9]{3}",k):
            raise ValueError("unknown CourtVision identifier")
        if r["league"]not in BOTH:
            raise ValueError("unknown competition")
        result[k]=r
    if len(result)!=805:
        raise ValueError("different games")
    return result


def trace_path(k):
    return HAWK/"ball_trajectory"/(k+"_ball_trajectory.csv")


def sheet_path(k):
    return HAWK/"play_by_play"/(k+"_pbp.csv")


def tournament(name):
    return {"australianopen":"ausopen","rolandgarros":"frenchopen"}[clean(name)]


def tour():
    data={}
    lookup=defaultdict(list)
    for league in BOTH:
        for year in ("2019","2020","2021"):
            for r in rows(TOP/league/f"{league}_matches_{year}.csv"):
                if r["tourney_level"]!="G"or r["tourney_name"]not in ("Australian Open","Roland Garros"):
                    continue
                event=tournament(r["tourney_name"])
                if (year,event)not in EDITIONS:
                    continue
                edition=year,event,league
                key="-".join((*edition,r["match_num"]))
                if (key in data or not re.fullmatch("[a-z0-9-]+",key)or r["tourney_date"][:4]!=year
                        or int(r["best_of"])!=(5 if league=="atp"else 3)):
                    raise ValueError("inconsistent tournament")
                lookup[edition].append((key,(r["winner_name"],r["loser_name"])))
                data[key]=dict(edition=edition,reference=r,order={})
    if len(data)!=1270 or not all(len(v)==127 for v in lookup.values()):
        raise ValueError("unlisted match")
    return data,lookup


def charted():
    book={}
    lookup=defaultdict(list)
    for sex,league in zip(("m","w"),BOTH,strict=True):
        for r in rows(CHART/f"charting-{sex}-matches.csv",defer_check=True):
            year=r["Date"][:4]
            if clean(r["Tournament"])not in ("australianopen","rolandgarros"):
                continue
            game=tournament(r["Tournament"])
            if (year,game)not in EDITIONS:
                continue
            k=r["match_id"]
            if k in book or k[9]!=sex.upper()or None in r or None in r.values():
                raise ValueError("unknown chart match")
            book[k]=r
            lookup[year,game,league].append((k,(r["Player 1"],r["Player 2"])))
    return book,lookup


def link():
    master,lookup=tour()
    cross,charts=charted()
    beat_ids,chart_ids,hawks={},{},{}
    for p in sorted(BEATS.glob("*-matches.csv")):
        for b in rows(p):
            code=b["match_num"]
            sex={"1":"atp","M":"atp","2":"wta","W":"wta"}[code[0]]
            identity=b["year"],b["slam"],sex
            key,side=unique(lookup,identity,alias(b["player1"]),alias(b["player2"]))
            row=master[key]
            k=b["match_id"]
            if ("beats"in row["order"]or k in beat_ids or row["reference"]["round"]!=ROUNDS[int(code[-3])]
                    or not k.startswith("-".join(identity[:2])+"-")):
                raise ValueError("duplicate point sheet or round mismatch")
            beat_ids[k]=key
            row["order"]["beats"]=side
            row["beats"]=k
    for k,h in runs().items():
        if h["match_type"]not in SINGLES:
            continue
        identity=h["year"],tournament(h["tournament"]),h["league"]
        key,side=unique(lookup,identity,alias(h["player1"]),alias(h["player2"]))
        row=master[key]
        if "hawk"in row["order"]or k in hawks:
            raise ValueError("duplicate court record")
        row["hawk"]=k
        hawks[k]=key
        row["order"]["hawk"]=side
        # Check the chart archive directly against the short contemporary names.
        a,b=(reduced(h[f"player{j}"])for j in (1,2))
        chart=unique(charts,identity,"aramos" if a=="aramosvinolas" else a,"aramos" if b=="aramosvinolas" else b)
        if chart:
            name,reverse=chart
            if name in chart_ids:
                raise ValueError("repeated chart")
            chart_ids[name]=key
            row["chart"]=name
            row["order"]["chart"]=side^reverse
    sizes=dict(beats=len(beat_ids),hawk=len(hawks),chart=len(chart_ids),candidates=len(cross))
    if sizes!=dict(beats=1267,hawk=792,chart=161,candidates=207):
        raise ValueError("different match intersection")
    return master,beat_ids,chart_ids,sizes


def cook(destination,selected,source,columns,keep,k):
    name=source[columns[0]]
    if name not in selected:
        return
    key=selected[name]
    if None in source or None in source.values():
        raise ValueError("incomplete point "+k)
    record={field:source[field]for field in columns[1:]}
    if keep and not record[keep].isdigit():
        raise ValueError("non-numeric point "+k)
    destination[key].append(record)


def path(key):
    return BASE/"linked"/(key+".json")


def build():
    sig=signature()
    matches,beats,charts,counts=link()
    print(counts,flush=True)
    points=defaultdict(list)
    columns=("match_id","PointNumber","SetNo","GameNo","PointWinner","PointServer","ServeNumber",
             "RallyCount","Speed_KMH","P1Score","P2Score","P1Ace","P2Ace","P1DoubleFault","P2DoubleFault")
    for f in sorted(BEATS.glob("*-points.csv")):
        for row in rows(f):
            if row["match_id"]not in beats:
                raise ValueError("orphan point")
            cook(points,beats,row,columns,"PointNumber","beats")
    human=defaultdict(list)
    columns=("match_id","Pt","Svr","PtWinner","Set1","Set2","Gm1","Gm2","Gm#","Pts","1st","2nd")
    for f in sorted(CHART.glob("*-points-*.csv")):
        for row in rows(f,defer_check=True):
            cook(human,charts,row,columns,"Pt","chart")
    counts.update(beatFiles=len(points),chartFiles=len(human),beatPoints=sum(map(len,points.values())),
                  chartPoints=sum(map(len,human.values())))
    print(counts,flush=True)
    if set(charts.values())-set(human)!={"2021-ausopen-atp-164"}or len(human)!=160:
        raise ValueError("changed chart coverage")
    hashes={}
    for key,d in sorted(matches.items()):
        raw=points.get(key,[])
        book=human.get(key,[])
        for group,no in ((raw,"PointNumber"),(book,"Pt")):
            idx=sorted(int(v[no]) for v in group)
            if idx and idx!=list(range(1,len(idx)+1)):
                raise ValueError("nonconsecutive points "+key+" "+no)
            group.sort(key=lambda v:int(v[no]))
        save(path(key),dict(key=key,**d,raw=raw,book=book))
        hashes[key]=file_hash(path(key))
    save(LIST,dict(signature=sig,count=counts,files=hashes))


def index():
    d=load(LIST)
    if d["signature"]!=signature()or len(d["files"])!=1270:
        raise ValueError("stale tennis index")
    return d


def linked(key,guide):
    if key not in guide["files"]or file_hash(path(key))!=guide["files"][key]:
        raise ValueError("broken point crosswalk "+key)
    return load(path(key))


if __name__=="__main__":
    if not LIST.exists():
        build()
    print(index()["count"])

