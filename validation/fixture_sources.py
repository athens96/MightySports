"""Link independently compiled schedules by named clubs, home/away and competition only."""
from __future__ import annotations

import csv
from datetime import datetime
import json
import re
from zipfile import ZipFile

from common import RAW, load


WY = RAW / "wyscout"
OF = RAW / "openfootball"
SB = RAW / "stats360/data"
# The order of names is irrelevant. An alias is resolved only inside its provider.
GROUPS = {
    364: ("en","E0","잉글랜드",380),
    795: ("es","SP1","스페인",380),
    426: ("de","D1","독일",306),
    524: ("it","I1","이탈리아",380),
    412: ("fr","F1","프랑스",380),
    102: ("eu",None,"유로 2016",51),
    28: ("wc",None,"월드컵 2018",64),
}
# Wyscout ID, openfootball name, Football-Data name
DOMESTIC = """
1609|Arsenal FC|Arsenal
1610|Chelsea FC|Chelsea
1611|Manchester United|Man United
1612|Liverpool FC|Liverpool
1613|Newcastle United|Newcastle
1619|Southampton FC|Southampton
1623|Everton FC|Everton
1624|Tottenham Hotspur|Tottenham
1625|Manchester City|Man City
1627|West Bromwich Albion|West Brom
1628|Crystal Palace|Crystal Palace
1631|Leicester City|Leicester
1633|West Ham United|West Ham
1639|Stoke City|Stoke
1644|Watford FC|Watford
1646|Burnley FC|Burnley
1651|Brighton & Hove Albion|Brighton
1659|AFC Bournemouth|Bournemouth
1673|Huddersfield Town|Huddersfield
10531|Swansea City|Swansea
2443|Werder Bremen|Werder Bremen
2444|Bayern München|Bayern Munich
2445|VfB Stuttgart|Stuttgart
2446|Bayer Leverkusen|Leverkusen
2447|Borussia Dortmund|Dortmund
2449|FC Schalke 04|Schalke 04
2450|Hamburger SV|Hamburg
2451|VfL Wolfsburg|Wolfsburg
2453|SC Freiburg|Freiburg
2454|Bor. Mönchengladbach|M'gladbach
2455|Hannover 96|Hannover
2457|Hertha BSC|Hertha
2460|1. FSV Mainz 05|Mainz
2462|Eintracht Frankfurt|Ein Frankfurt
2463|1. FC Köln|FC Koln
2481|FC Augsburg|Augsburg
2482|1899 Hoffenheim|Hoffenheim
2975|RB Leipzig|RB Leipzig
3766|Olympique Lyonnais|Lyon
3767|Paris Saint-Germain|Paris SG
3770|FC Nantes|Nantes
3771|Olympique Marseille|Marseille
3772|Girondins Bordeaux|Bordeaux
3774|Stade Rennais|Rennes
3775|OGC Nice|Nice
3776|Lille OSC|Lille
3777|FC Metz|Metz
3779|RC Strasbourg|Strasbourg
3780|Toulouse FC|Toulouse
3782|AS Saint-Étienne|St Etienne
3783|SM Caen|Caen
3785|EA Guingamp|Guingamp
3787|Montpellier HSC|Montpellier
3789|Amiens SC|Amiens
3795|ESTAC Troyes|Troyes
3799|Angers SCO|Angers
3804|Dijon FCO|Dijon
19830|AS Monaco|Monaco
674|Valencia CF|Valencia
675|Real Madrid|Real Madrid
676|FC Barcelona|Barcelona
677|Deportivo La Coruña|La Coruna
678|Athletic Club|Ath Bilbao
679|Atlético Madrid|Ath Madrid
680|Sevilla FC|Sevilla
682|Villarreal CF|Villarreal
683|Málaga CF|Malaga
684|Real Betis|Betis
687|Real Sociedad|Sociedad
691|Espanyol Barcelona|Espanol
692|RC Celta|Celta
695|Levante UD|Levante
696|CD Alavés|Alaves
698|Getafe CF|Getafe
701|SD Eibar|Eibar
712|CD Leganés|Leganes
714|UD Las Palmas|Las Palmas
756|Girona FC|Girona
3157|AC Milan|Milan
3158|AS Roma|Roma
3159|Juventus|Juventus
3161|Inter|Inter
3162|Lazio Roma|Lazio
3163|Udinese Calcio|Udinese
3164|Sampdoria|Sampdoria
3165|Chievo Verona|Chievo
3166|Bologna FC|Bologna
3172|Atalanta|Atalanta
3173|Cagliari Calcio|Cagliari
3176|ACF Fiorentina|Fiorentina
3185|Torino FC|Torino
3187|SSC Napoli|Napoli
3193|Genoa CFC|Genoa
3194|Hellas Verona|Verona
3197|FC Crotone|Crotone
3204|SPAL 2013 Ferrara|Spal
3219|Benevento Calcio|Benevento
3315|Sassuolo Calcio|Sassuolo
"""
STATS_ALIASES={"South Korea":"Korea Republic", "RC Deportivo La Coruña":"Deportivo La Coruña",
               "Celta Vigo":"Celta de Vigo", "Levante UD":"Levante"}


def decoded(name):
    return re.sub(r"\\u([0-9a-fA-F]{4})",lambda m:chr(int(m.group(1),16)),name).strip()


def wy_names():
    teams={t["wyId"]:decoded(t["name"])for t in load(WY/"teams.json")}
    if len(teams)!=142 or len(set(teams.values()))!=142:
        raise ValueError("unexpected Wyscout teams")
    return teams


def team_ids():
    teams=wy_names()
    of,fd={},{}
    for line in DOMESTIC.strip().splitlines():
        i,a,b=line.split("|")
        of[a]=fd[b]=int(i)
    if len(of)!=98 or len(fd)!=98 or len(set(of.values()))!=98:
        raise ValueError("league aliases")
    others=set(teams)-set(of.values())
    for i in others:
        of[{14855:"South Korea",8274:"Ireland"}.get(i,teams[i])]=i
    if len(of)!=142 or len(set(of.values()))!=142:
        raise ValueError("cup aliases")
    return of,fd


def ordered(q):
    sides={t["side"]:t for k,t in q["teamsData"].items() if int(k)==t["teamId"]}
    if len(q["teamsData"])!=2 or len(sides)!=2:
        raise ValueError("team mismatch")
    return sides["home"],sides["away"]


def match_rows():
    with ZipFile(WY/"matches.zip")as z:
        if len(z.infolist())!=7:
            raise ValueError("wrong Wyscout fixture archive")
        for p in sorted(z.namelist()):
            for row in json.loads(z.read(p)):
                if row["status"]!="Played":raise ValueError("unfinished")
                yield row


def unique(items):
    data={}
    for k,v in items:
        if k in data:raise ValueError("nonunique schedule key",k)
        data[k]=v
    return data


def wy_map():
    return unique(((r["competitionId"],*(t["teamId"]for t in ordered(r))),r)for r in match_rows())


def fd_map():
    _,fd=team_ids()
    def records():
        for key,(_,code,_,n) in GROUPS.items():
            if not code:continue
            with (RAW/"fd"/(code+".csv")).open(newline="",encoding="latin-1")as f:
                rows=list(csv.DictReader(f))
            if len(rows)!=n:raise ValueError(code)
            for q in rows:
                if q["Div"]!=code:raise ValueError(code)
                raw=q["Date"]
                day=datetime.strptime(raw,"%d/%m/%y" if len(raw)==8 else "%d/%m/%Y").date().isoformat()
                data=dict(date=day,ht=[int(q[s])for s in ("HTHG","HTAG")],
                          ft=[int(q[s])for s in ("FTHG","FTAG")],result=q["FTR"])
                for name,field in (("shot","S"),("target","ST"),("foul","F"),("corner","C"),("yellow","Y"),("red","R")):
                    data[name]=[int(q[s+field]) if q[s+field] else None for s in "HA"]
                yield (key,fd[q["HomeTeam"]],fd[q["AwayTeam"]]),data
    return unique(records())


def euros():
    """Read drawn 90-minute scores in brackets literally. Never infer HT from FT."""
    day=None
    pair=r"(\d+)-(\d+)"
    line_pattern=re.compile(
        r"^(?:\d+:\d+\s+)?(.+?)\s+(?:"+pair+r"\s+pen\.\s+)?"+pair+
        r"(?:\s+a\.e\.t\.\s+\("+pair+r"\))?\s+(.+?)\s*$")
    for line in (OF/"euro.txt").read_text().splitlines():
        if re.fullmatch(r"(Jun|Jul) [0-9]+",line.strip()):
            mo,d=line.split()
            day=f"2016-{6 if mo=='Jun' else 7:02}-{int(d):02}"
        if "@"not in line or line.lstrip().startswith("#"):continue
        r=line_pattern.fullmatch(line.split("@")[0].strip())
        if day is None or not r:raise ValueError(line)
        a,ph,pa,gh,ga,rh,ra,b=r.groups()
        values=dict(ft=[int(gh),int(ga)])
        if rh:values.update(et=values["ft"],ft=[int(rh),int(ra)])
        if ph:values.update(p=[int(ph),int(pa)])
        yield dict(date=day,team1=a,team2=b,score=values)


def of_map():
    of,_=team_ids()
    def records():
        for key,(name,_,__,n) in GROUPS.items():
            if key==102:
                rows=list(euros())
            else:
                p="worldcup.json"if key==28 else name+".1.json"
                rows=load(OF/p)["matches"]
            if len(rows)!=n:raise ValueError(key,len(rows))
            for r in rows:
                yield (key,of[r["team1"]],of[r["team2"]]),r
    return unique(records())


def sb_map():
    return unique((r["match_id"],r) for f in sorted((SB/"matches").glob("*/*.json"))for r in load(f))


def sb_pair():
    club={n:i for i,n in wy_names().items()}
    def pairs():
        for comp,slug in [(795,"11/1"),(28,"43/3")]:
            for r in load(SB/("matches/"+slug+".json")):
                names=[r[x+"_team"][x+"_team_name"]for x in ("home","away")]
                yield (comp,*(club[STATS_ALIASES.get(n,n)]for n in names)),r
    return unique(pairs())


def table(name,folder):
    with (RAW/folder/(name+".csv")).open(newline="",encoding="utf-8-sig")as f:
        yield from csv.DictReader(f)


def mart_map():
    """Match neutral hosts even if another compiler lists the pair in reverse."""
    names={n:i for i,n in wy_names().items()}
    names["South Korea"]=14855
    rows={}
    for q in table("results","mart"):
        key=(q["tournament"],q["date"][:4])
        code={("FIFA World Cup","2018"):28,("UEFA Euro","2016"):102}.get(key)
        if not code:continue
        k=(code,names[q["home_team"]],names[q["away_team"]],q["date"])
        if k in rows or (code,k[2],k[1],k[3]) in rows:
            raise ValueError("duplicate cup pair")
        rows[k]=dict(date=q["date"],score=[int(q[s+"_score"])for s in ("home","away")],
                     goals=[],shoot=None)
    for name in ("goalscorers","shootouts"):
        for q in table(name,"mart"):
            code={"2018":28,"2016":102}.get(q["date"][:4])
            if not code:continue
            k=(code,names.get(q["home_team"]),names.get(q["away_team"]),q["date"])
            if k not in rows or rows[k]["date"]!=q["date"]:continue
            if name=="goalscorers":
                rows[k]["goals"].append(dict(team=names[q["team"]],scorer=q["scorer"],
                    minute=q["minute"],own=q["own_goal"]=="TRUE",penalty=q["penalty"]=="TRUE"))
            else:
                if rows[k]["shoot"]:raise ValueError("multiple shootouts")
                rows[k]["shoot"]=names[q["winner"]]
    pairs={}
    for (comp,h,a),r in wy_map().items():
        if comp not in (28,102):continue
        k=(comp,h,a)
        day=r["dateutc"][:10]
        swapped=(*k,day) not in rows
        v=rows.pop((comp,a,h,day) if swapped else (*k,day))
        if r["dateutc"][:10]!=v["date"]:raise ValueError("date mismatch",k)
        if swapped:v["score"].reverse()
        pairs[k]=dict(v,reverse=swapped)
    if rows or len(pairs)!=115:
        raise ValueError("incomplete international coverage")
    return pairs


def fjel_name(name,yr):
    name=name.removesuffix(" Women's").removesuffix(" W")
    fixed={"German DR":"East Germany","Korea Republic":"South Korea","China PR":"China"}
    if yr<1991:
        fixed["Germany"]="West Germany"
    return fixed.get(name,name)


def fjel_map():
    """Match by exact calendar day, sex and unordered national teams, never by result."""
    competitions={"Women's World Cup":"WWC","FIFA World Cup":"WC"}
    def ids():
        for n,q in sb_map().items():
            code=competitions.get(q["competition"]["competition_name"])
            year=int(q["match_date"][:4])
            if not code or year>2022:continue
            sides=[fjel_name(q[k+"_team"][k+"_team_name"],year)for k in ("home","away")]
            k=(code,q["match_date"],*sorted(sides))
            yield k,(n,sides)
    queries=unique(ids())
    pairs={}
    refs={}
    for r in table("matches","fjel"):
        sides=[r[k+"_team_name"]for k in ("home","away")]
        code="WWC" if "Women's" in r["tournament_name"]else "WC"
        k=(code,r["match_date"],*sorted(sides))
        if k not in queries:continue
        n,order=queries.pop(k)
        pairs[n]=dict(key=r["match_id"],reverse=order!=sides,year=int(r["match_date"][:4]),
                      names=order,match=r,goals=[],cards=[],kicks=[],appear=[],subs=[])
        refs[r["match_id"]]=n
    # The Brazil–Romania game is dated June 9 in StatsBomb vs June 10 here.
    # Keep it in StatsBomb counts, outside the exact-day pair set.
    if set(queries)!={("WC","1970-06-09","Brazil","Romania")} or len(refs)!=len(pairs) or len(pairs)!=198:
        raise ValueError("unmatched World Cup schedule",len(pairs),list(queries)[:2])
    for fname,dst in [("goals","goals"),("bookings","cards"),("penalty_kicks","kicks"),
                      ("player_appearances","appear"),("substitutions","subs")]:
        for r in table(fname,"fjel"):
            if r["match_id"]in refs:
                obj=pairs[refs[r["match_id"]]]
                if r["team_name"]not in obj["names"]:raise ValueError("team")
                obj[dst].append(r)
    return pairs

