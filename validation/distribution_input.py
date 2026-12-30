"""Read the grouping, colour, stroke (not arrowhead) and matching dot in each goalkeeper chart."""
from __future__ import annotations

from collections import Counter
import time

from common import HERE,CACHE,RAW,OUT,load,save,guard,file_hash
import fifa_extract as source
from fifa_extract import require,pypdf,positions,EDITIONS
import fifa_reference as roster
from fifa_tables import read_name

TAG="delivery-chart"
HEADING="goalkeepingdistribution"
NAMES=("Kick from Feet","Kick from Hands","Throw Distribution","Total Distributions")
COLOURS={2022:[(.5412,.0824,.2196),(0.,.8118,.7176)],2023:[(.2157,.3529,.4157),(.5608,.8314,.3765)]}


def version():
    return guard(TAG,[HERE/n for n in ("DISTRIBUTION_INPUT.md","distribution_input.py",
        "fifa_extract.py","fifa_reference.py","fifa_tables.py","common.py")])


def path(year,slot):
    return CACHE/TAG/str(year)/f"{slot:02}.json"


def plots(stream,year):
    require(len(stream)<90000,"plot stream size")
    transform=colour=None
    frames=[dict(vectors=[],dots=[],fields=[],middle=0)for _ in range(4)]
    for j,(args,op)in enumerate(stream):
        if op==b"cm":transform=[float(t)for t in args]
        if op==b"RG":colour=tuple(round(float(t),4)for t in args)
        if transform is None:continue
        a,b,c,d,tx,ty=transform
        if not(12<a<13 and 12<d<13 and b==c==0.):continue
        panel=round((tx-75)/1000)
        require(0<=panel<=3 and abs(ty-478)<4 and abs(tx-75-1000*panel)<4,"chart alignment")
        frame=frames[panel]
        if op==b"re"and stream[j+1][1]==b"S":
            frame["fields"].append([float(t)for t in args])
        if op!=b"m":continue
        end=j+1
        stroke=stream[end][1]==b"l"and stream[end+1][1]==b"S"
        while end<len(stream)and stream[end][1]==b"c":end+=1
        dot=(end-j==17 and stream[end][1]==b"h"and stream[end+1][1]==b"f")
        if not (dot or stroke):continue
        x,y=map(float,args)
        if colour==(1.,1.,1.):
            if stroke and [x,y,*stream[j+1][0]]==[0,50,70,50]:frame["middle"]+=1
            continue
        require(colour in COLOURS[year],("distribution colours",year,colour))
        done=colour==COLOURS[year][0]
        if stroke:
            u,v=map(float,stream[j+1][0])
            frame["vectors"].append([done,x,y,u,v])
        if dot:
            ring=[(float(a[-2]),float(a[-1]))for a,_ in stream[j+1:end]]
            left=min(z[0]for z in ring)
            right=max(z[0]for z in ring)
            high=max(z[1]for z in ring)
            low=min(z[1]for z in ring)
            require(abs(right-left-2)<.01 and abs(high-low-2)<.01,"origin marker diameter")
            frame["dots"].append([done,(right+left)*.5,(low+high)*.5])
    return frames


def chart(page,cells,year,team,number):
    require(read_name(cells,435,960,31,82)==team["label"],"team name on diagram")
    require(all(tag in [t for x,y,t in cells]for tag in NAMES),"four distribution panels")
    require(Counter(t for x,y,t in cells if 412<y<427 and len(t)>1)=={"Complete":4,"Incomplete":4},"legend")
    counts=[]
    for xx,yy in ((162,490),(404,490),(644,490),(835,480)):
        digits=[int(t)for x,y,t in cells if abs(y-yy)<=4 and abs(x-xx)<13 and t.isdigit()]
        counts.append(digits)
    raw=plots(page.get_contents().operations,year)
    return dict(number=number,team=team["code"],digits=counts,panels=raw)


def extract(m,inventory,base):
    year,slot=m["year"],m["slot"]
    key=source.name(year,slot)
    data=source.read(year,slot,inventory,base)
    require(file_hash(RAW/key)==inventory[key]["digest"],"report file")
    doc=pypdf.PdfReader(RAW/key)
    require(not doc.is_encrypted and len(doc.pages)==data["total"],"pagination")
    pages=[]
    for j in range(31,36):
        page=doc.pages[j-1]
        cells=positions(page)
        if source.title(cells)==HEADING:
            panel=chart(page,cells,year,m["teams"][len(pages)],j)
            pages.append(panel)
    require(len(pages)==2 and pages[0]["number"]+1==pages[1]["number"],"pair of distribution charts")
    return pages


def signature(m,inventory,rev):
    year,slot=m["year"],m["slot"]
    return dict(revision=rev,match=m["id"],slot=slot,year=year,edition=file_hash(roster.path(year)),
              input=inventory[source.name(year,slot)]["digest"],library=pypdf.__version__)


def read(m,inventory,rev):
    z=load(path(m["year"],m["slot"]))
    require(z["signature"]==signature(m,inventory,rev),"same tournament and table")
    return z["charts"]


def run():
    started=time.monotonic()
    rev=version()
    ref=roster.version()
    base=source.rev()
    inventory=source.candidates()
    for year in EDITIONS:
        totals=Counter()
        for i,m in enumerate(roster.read(year,ref),1):
            p=path(year,m["slot"])
            if not p.exists():
                try:q=extract(m,inventory,base)
                except Exception:
                    print("failed",year,m["slot"],m["no"],flush=True)
                    raise
                save(p,dict(signature=signature(m,inventory,rev),charts=q))
            for chart_ in read(m,inventory,rev):
                totals.update(pages=1,strokes=sum(len(o["vectors"])for o in chart_["panels"][:3]),
                        all=len(chart_["panels"][-1]["vectors"]))
            if i%8==0:print(year,i,dict(totals),round(time.monotonic()-started,2),flush=True)
    require(version()==rev and roster.version()==ref and source.rev()==base,"unchanged code")


if __name__=="__main__":run()

