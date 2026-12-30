"""A post-hoc official draw check, separate from the initial point replay."""
from __future__ import annotations

from collections import Counter, defaultdict
import re
import pypdf

from common import HERE, RAW, OUT, guard, file_hash, save, load
import slam_index as index
import slam_rules as rules
import slam_score as score

TAG="slam-check"
DATA=OUT/TAG/"positions.json"
DRAW=RAW/"parisdraw/women-2019.pdf"
PREFIX="2019-frenchopen-wta-2"
SEMI=PREFIX+"601"
ARTICLE="https://www.rolandgarros.com/en-us/article/barty-anisimova-roland-garros-semifinal"
DRAW_SIG="f92bb9ef49a738b537daf3998751950adde2b49ea30be331a58370a35346211c"


def printed():
    if file_hash(DRAW)!=DRAW_SIG:
        raise ValueError("different WTA draw")
    doc=pypdf.PdfReader(DRAW)
    if len(doc.pages)!=2:
        raise ValueError("expected two halves")
    output={}
    fmt=re.compile(r"\d+/\d+(?:\(\d+\))?(?: \d+/\d+(?:\(\d+\))?){0,2}(?: Ab)?|WO")
    for page_number,page in enumerate(doc.pages):
        columns=defaultdict(list)
        def receive(text,cm,tm,font,size):
            value=text.strip()
            if fmt.fullmatch(value):
                stage=round(tm[4]/100)-2
                columns[stage].append((float(tm[5]),value))
        page.extract_text(visitor_text=receive)
        if set(columns)!=set(range(1,6)):
            raise ValueError("unexpected printed column")
        for k,rows in columns.items():
            n=64>>k
            if len(rows)!=n or len({y for y,t in rows})!=n:
                raise ValueError("ambiguous draw cells")
            for i,(y,text)in enumerate(sorted(rows,reverse=True),1):
                key=f"{PREFIX}{k}{page_number*n+i:02}"
                if key in output:
                    raise ValueError("duplicate draw cell")
                score_text="W/O" if text=="WO" else text.replace("/","-").replace(" Ab"," RET")
                result=rules.ref_sets(score_text,0)
                if not (2<=len(result)<=3 or score_text.endswith(" RET")or score_text=="W/O"):
                    raise ValueError("invalid printed score")
                output[key]=(page_number+1,score_text)
    if len(output)!=124:
        raise ValueError("draw coverage changed")
    output[SEMI]=(0,"6-7(4) 6-3 6-3")
    return output


def serving(ref,expected,counts):
    # Independent recount from game boundaries and first server. Each tiebreak
    # changes the first server of the following set, but is not a service game.
    if not ref["raw"]:
        raise ValueError("missing server")
    record=ref["reference"]
    first=(int(ref["raw"][0]["PointServer"])-1)^ref["order"]["beats"]
    server=first
    observed=[0,0]
    for a,b,tie in rules.ref_sets(record["score"],0):
        for i in range(a+b):
            if tie is None or i<a+b-1:
                observed[server]+=1
            server^=1
    sheet=[int(record[x+"_SvGms"])for x in ("w","l")]
    delta=[abs(u-v)for u,v in zip(observed,sheet,strict=True)]
    if expected!=[delta.count(0),2,sum(delta)]:
        raise ValueError("different service game reconstruction")
    counts["n"]+=1
    counts["total"]+=sum(sheet)==sum(observed)
    counts["both"]+=observed==sheet
    counts["first"]+=first==0
    if sum(observed)%2:
        counts["odd"]+=1
        counts["oddSheet"]+=sheet[0]>sheet[1]
        counts["oddReplay"]+=observed[0]>observed[1]
        counts["oddBoth"]+=observed==sheet


def source():
    guide=index.index()
    rev=score.version()
    docs={k:score.checked(k,guide,rev)for k in guide["files"]}
    fingerprint=dict(code=guard(TAG,[HERE/"slam_review.py",HERE/"SLAM_REVIEW.md"]),
                    inputs=guide["signature"],score=rev,pdf=file_hash(DRAW),
                    turns=[file_hash(score.path(k))for k in docs],reader=pypdf.__version__)
    return fingerprint,guide,docs


def run(guide,docs):
    proof=printed()
    controls=defaultdict(Counter)
    cells={}
    from slam_points import beat_points
    for key,r in docs.items():
        p=r["scores"].get("beats")
        accepted=bool(p and p["verified"])
        if not accepted and key not in proof:
            continue
        row=index.linked(key,guide)
        ref=row["reference"]
        if accepted and p["games"]:
            for group in ("all",*r["edition"]):
                serving(row,p["checks"]["SvGms"],controls[group])
        if key not in proof:
            continue
        if "beats"in row and row["beats"].split("-")[-1]!=ref["match_num"]:
            raise ValueError("point table does not match printed slot")
        page,value=proof[key]
        if not page and (key!=SEMI or ref["winner_name"]!="Ashleigh Barty"or ref["loser_name"]!="Amanda Anisimova"):
            raise ValueError("unexpected semifinalists")
        office=rules.ref_sets(value,0)
        tour=rules.ref_sets(ref["score"],0)
        cells[key]=dict(page=page,status=r["status"],tour=tour==office,eligible=accepted,observed=None)
        if accepted:
            order=row["order"]["beats"]
            events=beat_points(row["raw"])
            board=rules.Board("frenchopen",3,events[0].server)
            for v in events:
                board.step(v)
            played=[(d[order],d[order^1],d[2])for d in board.closed]
            if (played==tour)!=p["exact"]:
                raise ValueError("different replay on review")
            cells[key]["observed"]=played==office
            if not p["exact"]:
                diff=[n for n,(a,b)in enumerate(zip(tour,played,strict=True))if a!=b]
                if len(diff)!=1 or not p["games"]or not p["winner"]:
                    raise ValueError("unexpected mismatch class")
                n=diff[0]
                cells[key].update(stage=n+1,file=tour[n][-1],summary=played[n][-1],official=office[n][-1])
    mismatched={k for k,v in docs.items()if any(x["verified"]and not x["exact"]for x in v["scores"].values())}
    if len(cells)!=len(proof) or {k for k,d in cells.items()if "stage"in d}!=mismatched:
        raise ValueError("missing score disputes")
    return dict(services={k:dict(v)for k,v in controls.items()},checks=cells)


def checked():
    sig,_,_=source()
    d=load(DATA)
    if d["signature"]!=sig:
        raise ValueError("changed official audit")
    return d["results"]


if __name__=="__main__":
    if not DATA.exists():
        sig,g,rows=source()
        save(DATA,dict(signature=sig,results=run(g,rows)))
    d=checked()
    print(d["services"]["all"])
    print(Counter((v["status"],v["tour"],v["observed"])for v in d["checks"].values()))

