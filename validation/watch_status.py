"""Compare *already displayed* commentary to unexposed Bundesliga BallStatus.

The spectator reader receives neither the label nor the height of the ball.
Count scene and display times separately. A short delay can put a factual
sentence about a live pass on screen after play has stopped. An intentional
set-piece preview is not an open-play recommendation.
"""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path

import numpy as np
from common import file_hash, load
import feeds
import pitch_status


def combine(period, parts):
    if len(parts)!=2 or not np.isin(period,[1,2]).all() or np.any(np.diff(period)<0):
        raise ValueError("unexpected period")
    out=np.empty(period.size,dtype=np.int8)
    for i,a in enumerate(parts,1):
        mask=period==i
        if not mask.any() or len(a)!=mask.sum() or not np.isin(a,[-1,0,1]).all():
            raise ValueError("period size or state")
        out[mask]=a
    return out


def score(data,ticks,status):
    if len(ticks)!=len(status) or not np.isin(status,[-1,0,1]).all():
        raise ValueError("incompatible play status")
    n=len(ticks)
    if (n!=data["summary"]["frames"] or not np.all(np.diff(ticks)>0) or
        len(data["rows"])!=data["summary"]["cues"]):
        raise ValueError("different time base")
    c=Counter(samples=n)
    names={1:"active",0:"inactive",-1:"unknown"}

    def classify(name,values):
        c[name]+=len(values)
        for val,word in names.items():
            c[name+"_"+word]+=int(np.count_nonzero(values==val))

    def index(t):
        i=np.searchsorted(ticks,t-1e-6)
        if i>=n or abs(ticks[i]-t)>1e-5:
            raise ValueError("frame not on grid")
        return i

    classify("input",status)
    end=0
    for row in data["pauses"]:
        a,b=row["start"],row["end"]
        if a<end or b<=a or b>n or a!=index(row["t"]):
            raise ValueError("invalid pause")
        end=b
        c["spans"]+=1
        classify("held",status[a:b])
        classify("held_"+row["kind"],status[a:b])

    for row in data["rows"]:
        instant,when=row["observed"],row["t"]
        if instant>when:raise ValueError("future scene")
        observed=status[index(instant)]
        shown=status[index(when)]
        group="set" if row.get("signature","").split("/")[0] in ("corner","wall","restart") else "open"
        for key,v in (("cues",observed),("shown",shown),(group,observed)):
            c[key]+=1
            c[key+"_"+names[v]]+=1
        if observed==1 and shown==0:c["ended"]+=1
    return c


def evaluate(folder,subset="all"):
    run=load(folder/"summary.json")
    rate=run["rate"]
    if rate not in (5,10,25):raise ValueError("rate")
    ids=pitch_status.matches()
    rows=[]
    groups=defaultdict(Counter)
    for key in ids[:3] if subset=="dev" else ids:
        part="dev" if key in ids[:3] else "check"
        source=folder/f"{key}-{rate}-all.json"
        decisions=load(source)
        stamp=decisions["stamp"]
        coords=feeds.BASE/(key+".npz")
        if stamp["engine"]!=run["engine"] or file_hash(coords)!=stamp["coordinates"] or stamp["focus"]:
            raise ValueError(f"prediction stamp {source}")
        # Open the provider states only after all decisions have been made.
        label,status=pitch_status.paths(key)
        details=load(label)
        if details["hash"]!=file_hash(status) or details["source"]["data"]!=stamp["coordinates"]:
            raise ValueError(f"status source {key}")
        with np.load(coords,allow_pickle=False) as f,np.load(status,allow_pickle=False) as z:
            ticks=f["t"]
            all_states=combine(f["period"],[z[f"half{i}"][:,0] for i in (1,2)])
        take=np.r_[True,np.diff(np.floor(ticks*rate+1e-6))>0]
        counts=score(decisions,ticks[take],all_states[take])
        groups[part].update(counts)
        groups["all"].update(counts)
        rows.append(dict(key=key,part=part,prediction=file_hash(source),labels=details["hash"],counts=counts))
    return dict(hz=rate,engine=run["engine"],groups=groups,games=rows,scorer=file_hash(Path(__file__)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("predictions",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--dev",action="store_true")
    args=p.parse_args()
    result=evaluate(args.predictions,"dev" if args.dev else "all")
    with args.out.open("x") as f:
        json.dump(result,f,indent=2,allow_nan=False)
    print(json.dumps(result["groups"]))
