"""Controlled speed windows on measured coordinates. Uses the actual event logger, no labels."""
from __future__ import annotations

import argparse
from collections import Counter
from math import hypot, dist
import time

from common import HERE,CACHE,guard,load,save,file_hash
import playback
import pass_grid as g

TAG="speed-window-v2"
ARMS=("wide","past","future","long","any","agree")
WAITING=("future","long","any","agree")
LIMIT=1.55/10
KEEP="accepted"
SKIP=("unavailable","outside","break","jump","excess","smooth")
REASONS=(*SKIP,KEEP)


def version():
    return guard(TAG,[HERE/k for k in ("pass_motion.py","PASS_MOTION.md","pass_grid.py","playback.py")]+
                 [g.SOCCER/"src/football/possession.py",g.SOCCER/"src/football/game.py"])


def target(key,seen):
    return CACHE/TAG/(g.tag(key,seen)+".json")


def cut(first,last):
    if not last:
        return "unavailable"
    b=last["b"]
    if len(b)!=6 or b[3]!="coordinates" or not last["map"] or last["state"]!="play":
        return "unavailable"
    if not(0<=b[4]<=105 and 0<=b[5]<=68):
        return "outside"
    dt=last["t"]-first["t"]
    if first["scene"]!=last["scene"]or first.get("period")!=last.get("period")or not 0<dt<=LIMIT:
        return "break"
    if dist(b[4:],first["b"][4:])>.6+48*dt:
        return "jump"
    return None


def slope(a,b):
    dt=b["t"]-a["t"]
    if not 0<dt<=LIMIT*2+g.FLOAT:
        raise ValueError("unsupported support")
    return tuple((w-z)/dt for z,w in zip(a["b"][4:],b["b"][4:],strict=True))


def measure(a,b):
    after=hypot(*b)
    before=after if a is None else hypot(*a)
    delta=0. if a is None else dist(a,b)
    if max(before,after)>55:
        reason="excess"
    elif min(before,after)>3 and delta<max(3,.4*max(before,after)):
        reason="smooth"
    else:
        reason=KEEP
    return reason,*[round(z,4) for z in (before,after,delta)]


def speed_input(kind,past,future,wide_past,wide_future):
    if kind=="wide":
        return past,future
    if kind=="past":
        return wide_past,future
    if kind=="future":
        return past,wide_future
    if kind=="long":
        return wide_past,wide_future
    if kind not in ("agree","any"):
        raise ValueError(kind)
    # If the short window already makes the decision, preserve its inputs.
    short_allowed=measure(past,future)[0]==KEEP
    if short_allowed==(kind=="any"):
        return past,future
    return wide_past,wide_future


class Motion(g.Trace):
    def __init__(self,mode):
        if mode not in ARMS:
            raise ValueError("unknown setting")
        super().__init__(10,g.R5)
        self.mode=mode
        self.older=None
        self.second_prior=None
        self.pending=None
        self.future=None
        self.known=None
        self.causes={}
        self.totals=Counter()
        self.node=None

    def push(self,frame):
        if self.mode not in WAITING:
            if frame is not None:
                self.consume(frame,None)
            return
        if self.pending is not None:
            self.consume(self.pending,frame)
        self.pending=frame

    def consume(self,current,later):
        self.input_frame=current
        self.future=None
        self.known=current["t"]
        if self.mode in WAITING:
            expiry=current["t"]+LIMIT
            if later is None or later["t"]>expiry:
                self.known=expiry
            else:
                self.known=later["t"]
                self.future=later
        prior=self.prior
        self.node=None
        super().step(current)
        if prior and prior.get("owner")is not None:
            reason=cut(prior,current)
            if reason is None:
                if self.node is None:
                    raise ValueError("missed velocity test")
                value=self.node
            else:
                if self.node is not None:
                    raise ValueError("jump passed the speed test")
                value=[reason]
            self.record(prior,value)
        # At the next evaluation the contact timestamp is current.t.
        # prior will then be one step behind, older is two steps behind.
        if self.velocity is not None:
            self.second_prior,self.older=self.older,prior
        else:
            self.second_prior,self.older=None,None

    def record(self,frame,values):
        self.totals[values[0]]+=1
        if self.mode=="wide":
            tick=(frame["scene"],frame["t"])
            if tick in self.causes:
                raise ValueError("repeated input")
            self.causes[tick]=[frame["owner"],*values]

    def review(self,row,velocity,known):
        if self.known<known or self.known-known>LIMIT+g.FLOAT:
            raise ValueError("illegal look-ahead")
        if not row["owner"]:
            super().review(row,velocity,self.known)
            return
        current=self.input_frame
        # CoordinateLog reaches this hook only after confirming a contiguous
        # current pair. Extend either side only across another valid interval.
        prior=self.velocity
        if (prior is None)!=(self.older is None):
            raise ValueError("disconnected history")
        if self.older is not None and cut(self.older,row):
            raise ValueError("missing previous velocity")
        if self.older is not None and slope(self.older,row)!=prior:
            raise ValueError("previous velocity mismatch")
        if self.second_prior is not None:
            if self.older is None or cut(self.second_prior,self.older)or not self.second_prior["t"]<self.older["t"]<row["t"]:
                raise ValueError("disconnected two-step history")
            left=slope(self.second_prior,row)
        else:
            left=prior
        right=slope(row,self.future)if self.future is not None and not cut(current,self.future) else velocity
        if slope(row,current)!=velocity:
            raise ValueError("velocity mismatch")
        self.velocity,next_velocity=speed_input(self.mode,prior,velocity,left,right)
        self.node=list(measure(self.velocity,next_velocity))
        old=self.contact
        try:
            super().review(row,next_velocity,self.known)
            if (self.node[0]==KEEP)!=(self.contact is not old):
                raise ValueError("speed gate disagreement")
        finally:
            self.velocity=prior

    def finish(self):
        self.push(None)
        if self.prior and self.prior.get("owner")is not None:
            self.record(self.prior,["unavailable"])
        if self.totals[KEEP]!=len(self.contacts) or sum(self.totals.values())!=self.owners:
            raise ValueError("unexplained contact")
        outcome=self.payload()
        del outcome["contacts"]
        outcome["causes"]={k:self.totals[k]for k in REASONS}
        return outcome


def replay(key,seen,rev,prior):
    original=g.read(key,seen,prior)
    meta=load(g.BASE/(key+".json"))
    readers={k:Motion(k)for k in ARMS}
    for r in playback.observations(meta,10,seen):
        r["owner"]=playback.identified(r["p"],r["b"][4:]or None,g.R5,.25)
        for reader in readers.values():
            reader.push(r)
    outcomes={k:r.finish()for k,r in readers.items()}
    base=original["methods"]["wide"]
    q=outcomes["wide"]
    if any(base[k]!=v for k,v in q.items()if k!="causes")or readers["wide"].contacts!=base["contacts"]:
        raise ValueError("altered contact log")
    rows=[[scene,t,*info]for (scene,t),info in readers["wide"].causes.items()]
    if any(r["frames"]!=base["frames"]or r["owners"]!=base["owners"]or r["reviews"]!=base["reviews"]
           for r in outcomes.values()):
        raise ValueError("different sampling baseline")
    return dict(key=key,seen=seen,runs=outcomes,rows=rows,input=file_hash(g.destination(key,seen)),version=rev)


def read(key,seen,sig):
    data=load(target(key,seen))
    if (data["version"],data["input"],data["key"],data["seen"])!=(sig,file_hash(g.destination(key,seen)),key,seen):
        raise ValueError("wrong experiment")
    for k in ARMS:
        q=data["runs"][k]
        if sum(q["causes"].values())!=q["owners"]:
            raise ValueError("missing outcomes")
        for p in q["passes"]:
            lag=p["known"]-p["t"]
            if not 0<lag<=(2 if k in WAITING else 1)*LIMIT+g.FLOAT:
                raise ValueError("timing leak")
    base=data["runs"]["wide"]
    if Counter(x[3]for x in data["rows"])!=Counter(base["causes"]):
        raise ValueError("miscounted causes")
    return data


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("keys",nargs="*")
    args=parser.parse_args()
    if set(args.keys)-set(g.games()):
        raise ValueError("unknown sequence")
    sig,prior=version(),g.version()
    start=time.monotonic()
    for key,seen in g.variants():
        if args.keys and key not in args.keys:
            continue
        path=target(key,seen)
        if not path.exists():
            save(path,replay(key,seen,sig,prior))
        data=read(key,seen,sig)
        print(key,seen,*(len(data["runs"][k]["passes"])for k in ARMS),round(time.monotonic()-start,1),flush=True)
    assert version()==sig and g.version()==prior


if __name__=="__main__":
    main()

