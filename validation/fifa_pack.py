"""Publish the two named tournament summaries with no local document paths."""
from common import load
from fifa_score import TAG, FILES, EDITIONS, read, table
from fifa_extract import require


def collect():
    groups={str(year):read(year)for year in EDITIONS}
    a,b=groups.values()
    require(a["train"]==b["train"] and a["train"]["year"]==2022,"forecast split")
    ids=set()
    for year,current in groups.items():
        games=current["fixtures"]
        require([g["game"] for g in games]==list(range(1,65)), "visible fixture ids")
        require(all(g["url"].startswith("https://www.fifatrainingcentre.com/media/native/") and
                    str(g["year"])==year and g["id"]not in ids for g in games), "public links")
        ids.update(g["id"]for g in games)
    require(len(ids)==128 and sum(v["audit"]["samples"]["assessed"]for v in groups.values())==90645,
            "camera counts")
    return groups


def csv_files():
    return {k+".csv":[q for year in EDITIONS for q in load(table(k,year))]for k in FILES}

