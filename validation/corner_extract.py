"""Read numeric corner tables and check the corresponding vector layers, in a private cache."""
from __future__ import annotations

from collections import Counter
import time

from common import RAW,OUT,CACHE,HERE,load,save,file_hash,guard
import fifa_extract as original
from fifa_extract import pypdf,require,positions,title,EDITIONS

TAG="corner-drawing"
HEAD="setplayscorners"


def version():
    return guard(TAG,[HERE/p for p in ("corner_extract.py","CORNER_INPUT.md","fifa_extract.py")])


def path(year,slot):
    return CACHE/TAG/str(year)/f"{slot:02}.json"


def diagrams(page):
    stream=page.get_contents().operations
    require(len(stream)<45000,"corner operators")
    marks=[]
    field=[]
    paths=[]
    scales=[]
    paint=None
    cm=None
    for j,(args,op)in enumerate(stream):
        if op==b"cm":
            cm=list(map(float,args))
            if 16<cm[0]<19 and 16<cm[3]<19:scales.append(cm)
        if op==b"rg":paint=list(map(float,args))
        if cm is None:continue
        if 16<cm[0]<19:
            if op==b"re":field.append(list(map(float,args)))
            if op==b"m"and j+2<len(stream)and stream[j+1][1]==b"l"and stream[j+2][1]in (b"S",b"f"):
                end=stream[j+1][0]
                paths.append([stream[j+2][1].decode("ascii"),*map(float,args),*map(float,end)])
        if op==b"m"and 3.<cm[0]<3.2 and cm[1]==cm[2]==0:
            coords=[list(map(float,args))]
            end=j+1
            while end<len(stream)and stream[end][1]==b"c":
                coords.append(list(map(float,stream[end][0][-2:])))
                end+=1
            if end<len(stream)and stream[end][1]==b"h":end+=1
            if not (end<len(stream)and stream[end][1]==b"f"and len(coords)>10):continue
            a,b=zip(*coords)
            if max(abs(max(a)-min(a)-(max(b)-min(b))),abs(cm[0]-cm[3]))>.03:continue
            x=round(.24*((max(a)+min(a))*.5*cm[0]+cm[4]),4)
            y=round(.24*((max(b)+min(b))*.5*cm[3]+cm[5]),4)
            if 300<x<640 and 70<y<358:
                marks.append([x,y,paint,round(max(a)-min(a),3)])
    return dict(marks=marks,field=field,paths=paths,scales=scales)


def page_data(page,number):
    cells=positions(page)
    require(title(cells)==HEAD,"correct heading")
    # Omit player lines. Keep only the title, total counters, row labels and chart letters.
    kept=[[x,y,t]for x,y,t in cells if y<82 or
        (x<305 and y<395)or (x>=641 and y<=380)or(310<x<640 and y<327 and t in ("L","R"))
        or (310<x<640 and 455<y<500 and t.isdigit())]
    return dict(number=number,cells=kept,**diagrams(page))


def extract(year,slot,metadata,parser):
    d=original.read(year,slot,metadata,parser)
    pages=[v[0]for v in d["sections"]if v[1]==HEAD]
    require(len(pages)==2 and pages[1]==pages[0]+1,"pair of set play reports")
    fn=original.name(year,slot)
    require(file_hash(RAW/fn)==metadata[fn]["digest"],"same PDF")
    pdf=pypdf.PdfReader(RAW/fn)
    require(not pdf.is_encrypted and len(pdf.pages)==d["total"],"same pagination")
    return [page_data(pdf.pages[i-1],i)for i in pages]


def signature(year,slot,metadata,rev):
    name=original.name(year,slot)
    return dict(revision=rev,digest=metadata[name]["digest"],name=name,parser=pypdf.__version__)


def read(year,slot,metadata,rev):
    item=load(path(year,slot))
    require(item["signature"]==signature(year,slot,metadata,rev),"set play cache")
    return item["pages"]


def run():
    rev=version()
    parser=original.rev()
    metadata=original.candidates()
    start=time.monotonic()
    for year in EDITIONS:
        counts=Counter()
        for slot in range(1,65):
            target=path(year,slot)
            if not target.exists():
                q=extract(year,slot,metadata,parser)
                save(target,dict(signature=signature(year,slot,metadata,rev),pages=q))
            for p in read(year,slot,metadata,rev):
                counts.update(dict(pages=1,markers=len(p["marks"]),sides=sum(t in ("L","R")for x,y,t in p["cells"])))
            if slot%16==0:print(year,slot,dict(counts),round(time.monotonic()-start,1),flush=True)
    require(version()==rev and original.rev()==parser,"unchanged report code")


if __name__=="__main__":run()
