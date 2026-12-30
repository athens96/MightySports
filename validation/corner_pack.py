"""Publish aggregate set-piece views. Keep source plots and individual actions private."""
from common import ratio
import corner_score as comparison
from corner_score import TAG,EDITIONS,require,ARMS,CONDITIONS,REFERENCE,RANGES,CATEGORIES
from graph_numbers import merge

CASES={
    2022:dict(game=18,club=1,count=7,first=7,other=6,name="L’Équipe",
        link="https://www.lequipe.fr/Football/match-direct/coupe-du-monde/2022/qatar-senegal-live/530433",text="세네갈의 코너킥은 레키프의 획득 수와 FIFA 보고서가 같습니다."),
    2023:dict(game=56,club=0,count=7,first=6,other=7,name="The Fishy",
        link="https://thefishy.co.uk/livematch2/colombia-w-v-jamaica-w-1106509",text="콜롬비아의 코너킥은 더 피시의 집계와 StatsBomb 사건 수가 같습니다.")
}


def collect(cups):
    rev=comparison.version()
    values={}
    for year in EDITIONS:
        table=comparison.read(year,rev)
        listed={m["game"]:m for m in cups[str(year)]["fixtures"]}
        missing=[]
        for q in table["fixtures"]:
            e=listed[q["game"]]
            q["team"]=e["teams"][q["club"]]["listed"]
            opponent=e["teams"][1-q["club"]]["listed"]
            q["opponent"]=opponent
            a,b=q["first"],q["other"]
            if a["total"]!=b["total"]:missing.append((q["game"],q["club"],a["total"],b["total"]))
            require(a["short"]+a["area"]+a["edge"]==a["left"]+a["right"]==a["total"],"official delivery")
            require(a["total"]==a["absent"]+a["own"]+a["other"]and
                    a["contact"]==a["located"]+a["origin"]+a["unlined"],"official contact")
            require(b["passCount"]+b["shot"]==b["total"]==b["lost"]+b["complete"]+b["incomplete"]and
                    b["contact"]+b["missing"]==b["total"]==b["left"]+b["right"],"event accounting")
        extra=CASES[year]
        require(missing==[tuple(extra[k]for k in ("game","club","first","other"))],"same discrepancy")
        for k in ("first","other"):
            require(merge(q[k]for q in table["fixtures"])==table[k],"all reports")
        table["exception"]=extra
        values[str(year)]=table
    return values


def csv_files(data):
    counts=[]
    points=[]
    per_game=[]
    reviews=[]
    for year,q in data.items():
        for name,(pdf,stream)in CATEGORIES.items():
            counts.append(dict(year=year,metric=name,official=pdf,events=stream,**q["counts"][name]))
        for arm in ARMS:
            for condition in REFERENCE:
                for control in CONDITIONS:
                    stats=q["spatial"][arm][condition][control]
                    points.append(dict(year=year,location=arm,team=condition,control=control,**stats))
        for item in q["fixtures"]:
            z=dict(year=year,game=item["game"],club=item["club"],team=item["team"],opponent=item["opponent"],
                  page=item["number"],otherGame=item["nextGame"])
            per_game.append(dict(**z,**{k+"_"+name:n for k in ("first","other")for name,n in item[k].items()}))
            for name,record in item["test"].items():
                reviews.append(dict(**z,condition=name,**record))
    return {"corner-counts.csv":counts,"corner-locations.csv":points,"corner-matches.csv":per_game,"corner-checks.csv":reviews}


if __name__=="__main__":
    from fifa_pack import collect as cup
    result=collect(cup())
    print({k:len(v)for k,v in csv_files(result).items()})
