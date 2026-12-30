"""Validate all official corner pages, including the two marker layers, against the totals."""
from __future__ import annotations
from collections import Counter
from math import dist

from common import CACHE,HERE,load,guard,file_hash,save
import corner_extract as raw
from corner_extract import EDITIONS,require
import fifa_reference as fixtures
from fifa_tables import baselines,joined,plain,read_name

TAG="corner-official"
DELIVERY=("area","short","edge")
STYLE=("inswing","outswing","driven")
SIDE=("left","right","total")
FIELDS=("total","contact","own","other","located","absent","unclear","unlined","origin",*DELIVERY,*STYLE,"left","right")


def version():
    return guard(TAG,[HERE/v for v in ("CORNER_INPUT.md","CORNER_FILTER.md","corner_extract.py","corner_tables.py","fifa_tables.py",
                             "fifa_extract.py","fifa_reference.py","common.py")])


def path(year):return CACHE/TAG/f"{year}.json"


def number(cells,x0,x1,low,high,optional=False):
    a=[(x,t)for x,y,t in cells if x0<=x<x1 and low<y<high]
    if not a and optional:return 0
    t=joined(a)
    require(t.isdecimal()and int(t)<=100,(x0,low,t,"numeric cell"))
    return int(t)


def match_heading(cells,region,name):
    x0,x1,y0,y1=region
    require(read_name(cells,x0,x1,y0,y1)==name,("heading",name))


def stats(cells):
    attempts=number(cells,32,128,319,343)
    match_heading(cells,(30,146,355,375),"totalcorners")
    match_heading(cells,(640,742,88,114),"deliverytype")
    match_heading(cells,(742,816,88,114),"fromleftside")
    match_heading(cells,(816,884,88,114),"fromrightside")
    match_heading(cells,(884,950,88,114),"total")
    sections=baselines(cells,120,380)
    headers={plain(joined([(x,t)for x,t in line if 641<=x<742])):h for h,line in sections}
    require("deliverystyle"in headers,"style header")
    counts={}
    breakdown={}
    for name,origin in zip(DELIVERY,("directtoarea","short","edgeofpenaltyarea"),strict=True):
        y=headers[origin]
        values=[number(cells,left,right,y-2,y+2,True)for left,right in ((748,816),(816,884),(884,950))]
        require(values[0]+values[1]==values[2],("sides do not add up",name,values))
        counts[name]=values[2]
        breakdown[name]=dict(zip(SIDE,values,strict=True))
    require(sum(counts.values())==attempts,"delivery categories")
    for key in SIDE[:2]:
        counts[key]=sum(v[key]for v in breakdown.values())
    for name in STYLE:
        y=headers[name]
        require(y>headers["deliverystyle"],"style label order")
        counts[name]=number(cells,875,949,y-2,y+2,True)
    own=number(cells,330,466,464,490)
    other=number(cells,475,624,464,490)
    contact=own+other
    require(contact<=attempts,"team first contact totals")
    counts.update(total=attempts,contact=contact,own=own,other=other,absent=attempts-contact,
                 unclear=attempts-sum(counts[k]for k in STYLE))
    return counts,breakdown


def strokes(d):
    scales=d["scales"]
    require(len(scales)==3 and scales[1:]==[scales[0],scales[0]],"same chart transform")
    scale=scales[0]
    require([0.,0.,70.,100.]in d["field"] and [14.8400002,0.,40.32,16.5]in d["field"],"pitch boundaries")
    paths=d["paths"]
    require(paths[0]==["S",0,50,70,50],"midfield")
    lines=[]
    fill=None
    for tag,*pts in paths[1:]:
        if tag=="f":
            require(fill is None,"pending line")
            fill=pts
        else:
            require(tag=="S"and (fill is None or fill==pts),"corresponding stroke")
            fill=None
            lines.append(pts)
    require(fill is None,"missing stroke")
    return lines,scale


def check(d,counts):
    letters=[[x,y,t]for x,y,t in d["cells"]if 310<x<640 and 83<y<327 and t in ("L","R")]
    markers=[q for q in d["marks"] if q[3]==15]
    keys=[q for q in d["marks"] if q[3]==12]
    require(len(keys)==2 and keys[0][2]!=keys[1][2]and keys[0][0]<keys[1][0]and all(m[1]>324 for m in keys),"legend")
    require(len(letters)==len(markers)==counts["contact"]and len(markers)+2==len(d["marks"]),"label count")
    lines,(a,u,v,b,x0,y0)=strokes(d)
    require(u==v==0 and a>0 and b>0,"flat axes")
    j=0
    marks=[]
    for (x,y,clr,_),(x1,y1,side)in zip(markers,letters,strict=True):
        require(1.4<x-x1<3.7 and 2.<y1-y<3.5,"marker aligned with side")
        require(clr in (keys[0][2],keys[1][2]),"unrecognised first contact")
        p=None
        suspect=False
        if j<len(lines):
            s,t,m,n=lines[j]
            z=.24*(a*m+x0),.24*(b*n+y0)
            if dist([x,y],z)<1.:
                require((s<35)==(side=="L"),"start is on the labelled side")
                suspect=not (min(abs(s),abs(70-s))<5 and abs(t)<5)
                if not suspect:p=[105.-n*1.05,m*68/70]
                j+=1
        if not suspect and p is None:require(y<111. and (x<340 if side=="L"else x>620),"only corner without stroke")
        marks.append(dict(side="left"if side=="L"else"right",own=clr==keys[0][2],point=p,origin=suspect))
    require(j==len(lines)and sum(t["own"]for t in marks)==counts["own"],"all lines and colours")
    counts["unlined"]=len(marks)-j
    counts["origin"]=sum(q["origin"]for q in marks)
    counts["located"]=j-counts["origin"]
    require(counts["located"]==sum(q["point"]is not None for q in marks),"observed contacts")
    return marks


def convert(document,club):
    cells=document["cells"]
    require(read_name(cells,435,960,31,82)==club["label"],"report team")
    totals,by=stats(cells)
    points=check(document,totals)
    return dict(code=club["code"],page=document["number"],total=totals,by=by,plot=points)


def signature(year,rev):
    return dict(code=rev,fixture=file_hash(fixtures.path(year)),sources=[file_hash(raw.path(year,s))for s in range(1,65)])


def read(year,rev):
    d=load(path(year))
    require(d["signature"]==signature(year,rev)and len(d["games"])==64,"same report tables")
    return d["games"]


def parse(year,registry,source,link):
    records=[]
    for m in fixtures.read(year,link):
        teams=[]
        pages=raw.read(year,m["slot"],registry,source)
        for q,t in zip(pages,m["teams"],strict=True):
            try:teams.append(convert(q,t))
            except (ValueError,KeyError)as e:raise ValueError((year,m["slot"],q["number"],e))from e
        records.append(dict(no=m["no"],id=m["id"],slot=m["slot"],teams=teams))
    return records


def run():
    rev=version()
    source=raw.version()
    link=fixtures.version()
    registry=raw.original.candidates()
    for year in EDITIONS:
        if not path(year).exists():
            sig=signature(year,rev)
            rows=parse(year,registry,source,link)
            require(signature(year,rev)==sig and version()==rev,"stable numeric source")
            save(path(year),dict(signature=sig,games=rows))
        games=read(year,rev)
        z=Counter()
        for m in games:
            for t in m["teams"]:z.update(t["total"])
        print(year,dict(z),flush=True)


if __name__=="__main__":run()
