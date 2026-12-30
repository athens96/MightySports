"""Instrument the two unchanged 10 Hz contact readers before loading pass labels."""
from __future__ import annotations
from math import dist
import time

from common import OUT,CACHE,HERE,SOCCER,file_hash,guard,save,load
from camera_inventory import require
import delivery_inputs as variants
from delivery_inputs import grid,board,motion,playback

TAG="contact-intervals"
REPORT=OUT/TAG/"traces.json"
WINDOWS={"native":(51,3.5),"far":(80,3.5),"slow":(51,5.),"both":(80,5.)}
MODES=("native","long")
KEYS=("scene","track","other","side","from","t","known")


def version():
    return dict(code=guard(TAG,[HERE/k for k in ("DELIVERY_SPAN.md","delivery_span.py",
      "delivery_inputs.py","delivery_board.py","pass_motion.py","pass_grid.py","playback.py",
      "camera_inventory.py","common.py")]+[SOCCER/"src/football/possession.py"]),
      grid=grid.version(),motion=motion.version(),engine=variants.version())


def path(key,seen):return CACHE/TAG/(grid.tag(key,seen)+".json")


def signature(key,seen,v):
    return dict(key=key,seen=seen,code=v,series=file_hash(grid.destination(key,seen)),
       alternate=file_hash(motion.target(key,seen)),trial=file_hash(variants.path(key,seen,"long")),
       actual=file_hash(playback.path(key,10,seen)),roster=file_hash(board.BASE/(key+".json")),
       coordinates=file_hash(board.BASE/(key+".npz")))


def proposed(first,last):
    if first.tag==last.tag or first.side!=last.side:return None
    span=last.time-first.time
    count=last.sample-first.sample+1
    length=dist(first.foot,last.foot)
    shift=dist(first.ball,last.ball)
    if span<.18-1e-6 or count<3 or length<2.1 or shift<=1.55 or length/(span+.15)>=40:return None
    return tuple(k for k,(m,t)in WINDOWS.items()if span<=t and length<m)


class Trace:
    def __init__(self,*args):
        self.serial=0
        self.contacts_seen=[]
        self.edges=[]
        super().__init__(*args)

    def reset(self):
        super().reset()
        self.serial+=1

    def review(self,row,velocity,known):
        first=self.contact
        n=len(self.events)
        super().review(row,velocity,known)
        last=self.contact
        if last is first:return
        scene,t,tag,at=self.contacts[-1]
        require((row["scene"],last.time,last.tag)==(scene,t,tag)and t<at,"contact timing")
        self.contacts_seen.append([scene,t,tag,self.serial])
        if first is None or first.side!=last.side or first.tag==last.tag:return
        require(self.contacts_seen[-2]==[scene,first.time,first.tag,self.serial],"previous consecutive contact")
        eligibility=proposed(first,last)
        actual=(len(self.events)>n)
        require(bool(eligibility and "native"in eligibility)==actual,"same short pass decision")
        if eligibility is None:return
        edge=dict(t=last.time,track=first.tag,other=last.tag,scene=scene,side=last.side,
            known=at,**{"from":first.time})
        if actual:require(edge=={k:self.events[-1][k]for k in KEYS},"exact live event fields")
        self.edges.append(dict(edge,arms=eligibility))


class Base(Trace,grid.Trace):pass
class Expanded(Trace,motion.Motion):pass


def select(edges,policy):
    require(policy in WINDOWS,"fixed span policy")
    return [{k:e[k]for k in KEYS}for e in edges if policy in e["arms"]]


def make(key,seen,v):
    a=Base(10,grid.R10)
    b=Expanded("long")
    frames=[]
    for row in playback.observations(load(board.BASE/(key+".json")),10,seen):
        a.step(row)
        wide=dict(row,owner=playback.identified(row["p"],row["b"][4:]or None,grid.R5,.25))
        b.push(wide)
        tracks=sum(1<<item[0]for item in row["p"])if row["b"]else 0
        frames.append([row["scene"],row["t"],tracks,row["owner"],wide["owner"]])
    after=b.finish()
    old=grid.read(key,seen,v["grid"])
    compare=motion.read(key,seen,v["motion"])
    require(a.payload()==old["methods"]["native"]and after==compare["runs"]["long"],"same original events")
    observed,_=variants.read(key,seen,"long",v["engine"])
    require([{**q,"id":f"v{i}"}for i,q in enumerate(b.events)]==observed,"same alternate events")
    prior=load(playback.path(key,10,seen))
    require([{**q,"id":f"v{i}"}for i,q in enumerate(a.events)]==prior["events"],"same original replay")
    outputs={}
    for mode,reader,result in (("native",a,a.payload()),("long",b,after)):
        require(select(reader.edges,"native")==result["passes"]and len(reader.contacts)==len(reader.contacts_seen),
            "preserved exact pass sequence")
        outputs[mode]=dict(contacts=reader.contacts_seen,edges=reader.edges,
            counts={k:len(select(reader.edges,k))for k in WINDOWS})
    return dict(frames=frames,outputs=outputs)


def read(key,seen,v):
    doc=load(path(key,seen))
    require(doc["signature"]==signature(key,seen,v),"same measured clocks")
    return doc["trace"]


def main():
    v=version()
    start=time.monotonic()
    done={}
    for key in board.roster():
        for seen in variants.scopes(key):
            p=path(key,seen)
            if not p.exists():
                stamp=signature(key,seen,v)
                item=make(key,seen,v)
                require(stamp==signature(key,seen,v),"unchanged contact reader")
                save(p,dict(signature=stamp,trace=item))
            trace=read(key,seen,v)
            done[p.name]=dict(size=len(trace["frames"]),file=file_hash(p))
            print(len(done),key,seen,len(trace["frames"]),round(time.monotonic()-start,2),flush=True)
    require(len(done)==46 and v==version(),"26 contact studies")
    save(REPORT,dict(signature=v,targets=done))


if __name__=="__main__":main()
