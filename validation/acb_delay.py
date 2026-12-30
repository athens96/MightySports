"""Post-hoc survival check on the original 149 switch calls. No product change."""
from __future__ import annotations
import math
from collections import Counter
import numpy as np

from acb import positions
from acb_source import TRACK,fixtures
from acb_trace import read
from common import HERE,OUT,guard,load,save
from score_acb import TAG

DELAY="acb-delay"
TICKS=(13,25)


def held(players,who,defense,current,former):
    """Return None when necessary people disappear, else whether both assignments hold."""
    pos={str(int(j)):(x,y)for j,x,y,_ in players if j}
    if any(i not in pos for i in (who,current,defense,former)):
        return None
    home=any(i==int(who)for i in players[:5,0])
    ids=[str(int(i))for i in (players[5:,0]if home else players[:5,0])]
    def nearest(a):
        return min(((key,math.dist(pos[a],pos[key]))for key in ids if key in pos),key=lambda item:item[1])
    a,x=nearest(who)
    b,y=nearest(defense)
    return a==current and b==former and x<=2.4 and y<=2.4


def persistence(q,t,p,b):
    frame=q["changed"]
    i=int(t[:,0].searchsorted(frame))
    assert t[i,0]==frame
    n=max(TICKS)+1
    sl=slice(i,i+n)
    visible=p[sl]
    xy,_,_=positions(visible,b[sl],False)
    flags=[]
    for j,players in enumerate(xy):
        if t[i+j,0]!=frame+j or t[i+j,1]!=q["period"]or b[i+j,3]<0:
            break
        value=held(players,q["id"],q["to"],q["replacement"],q["guard"])
        if value is None:
            break
        flags.append(value)
    assert flags[0] is True
    return {str(s):dict(available=len(flags)>s,end=len(flags)>s and flags[s],
                        all=len(flags)>s and all(flags[:s+1]))for s in TICKS}


def test(k):
    with np.load(TRACK/f"{k}.npz")as z:
        t,p,b=z["t"],z["p"],z["b"]
    result=[]
    for q in read(k)["tries"]:
        if "changed"not in q:
            continue
        result.append(dict(scene=q["period"],t=q["t"],id=q["id"],to=q["to"],known=q["changed"],
                           guard=q["guard"],other=q["replacement"],wait=persistence(q,t,p,b)))
    d=load(OUT/TAG/f"{k}.json")
    switches={r["ref"]for r in d["refs"]["screen"]if r["switch"]}
    hits=d["cells"]["full25"]["linked"]["screen"]
    linked={(q["scene"],q["t"],q["id"],q["to"]):q for q in hits if q["switch"]}
    for y in result:
        h=linked.pop((y["scene"],y["t"],y["id"],y["to"]),None)
        if h:
            assert h["switchAt"]==y["known"]
        y["ref"]=h["ref"]if h else None
        y["hit"]=y["ref"]in switches
    assert not linked
    a=d["cells"]["full25"]["score"]["base"]["switch"]
    assert len(result)==a["pred"]and sum(q["hit"]for q in result)==a["tp"]
    return dict(game=k,rows=result)


if __name__=="__main__":
    guard("acb-delay",[HERE/"acb_delay.py",HERE/"ACB_WAIT.md"])
    for k in fixtures():
        out=test(k)
        save(OUT/DELAY/f"{k}.json",out)
        print(k,len(out["rows"]),flush=True)
