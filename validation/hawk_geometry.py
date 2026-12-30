"""Court-space geometry, human annotations and production direction decisions in distinct layers."""
from __future__ import annotations

from collections import Counter
import subprocess
import numpy as np

from common import HERE, STUDIO, load, file_hash
import hawk_trace as h
import hawk_symbols as supplements

JS=HERE/"hawk_app.mjs"
TENNIS=STUDIO/"web/court-tennis.mjs"
GEO=STUDIO/"web/court-geometry.json"
STRIKE=h.LENGTH/2
CENTER=h.HALF*.4
BODY=h.HALF/3
WIDE=h.HALF*2/3
DEEP=(STRIKE+h.SERVICE)/2
TRAIN=("2019","2020")
TEST="2021"
TASKS=("provider","service","target","depth","route","change","winner")
EXPECTED=dict(provider=3,service=3,target=3,depth=3,route=2,change=2,winner=2)
PRIMARY=dict(provider="thirds",service="thirds",target="bounce",depth="next",route="app",change="app",winner="landing")


def as_code(values):
    return np.asarray(values,dtype=np.int8)


def run_js(pairs):
    if pairs.shape[1]!=2 or not np.isfinite(pairs).all():
        raise ValueError("invalid court pair")
    if not len(pairs):
        return np.empty(0,dtype=np.uint8)
    binary=np.asarray(pairs,dtype="<f8").tobytes(order="C")
    answer=subprocess.run(["node",str(JS)],input=binary,stdout=subprocess.PIPE,check=True)
    labels=np.frombuffer(answer.stdout,dtype="u1")
    if len(labels)!=len(pairs) or labels.max()>2:
        raise ValueError("unexpected court signal")
    return labels


def current(a,b):
    # Mirror the production expression to check that axis and centre are exact,
    # including borderline floating-point comparisons. JS supplies the reported data.
    center=load(GEO)["tennis"]["size"][1]/2
    x,y=a+center,b+center
    wide=(np.abs(y-x)>2.5)&((x-center)*(y-center)<-.65)
    line=(np.abs(y-x)<=2.2)&(np.abs(x-center)>1.2)&(np.abs(y-center)>.9)
    return as_code(np.where(wide,1,np.where(line,2,0)))


def normalize(x,y):
    # When the opponent at positive x faces the net, their right is positive y.
    return np.where(x<0,y,-y)


def base(rally):
    x,y,bx,by=rally[:,2:6].T
    span=bx-x
    if np.any(abs(span)<1)or np.any(bx*x>=0):
        raise ValueError("short or reversed flight")
    return y+(-np.sign(x)*STRIKE-x)*(by-y)/span


def sides(distance,radius):
    return as_code(np.where(distance>radius,1,np.where(distance< -radius,3,2)))


def service(y,inner,outer):
    if not 0<inner<outer<h.HALF:
        raise ValueError("invalid service width")
    width=abs(y)
    # Human codes 4,5,6 become 1=wide, 2=body, 3=T.
    return as_code(np.where(width>outer,1,np.where(width<inner,3,2)))


def depth(x):
    return as_code(np.where(abs(x)<=h.SERVICE,1,np.where(abs(x)<=DEEP,2,3)))


def adjacent(table):
    if not len(table):
        return np.zeros(0,dtype=bool)
    return np.r_[False,(np.diff(table[:,0])==0)&(np.diff(table[:,1])==1)]


def course(tag,linked):
    prior=np.roll(tag,1)
    valid=linked&np.isin(prior,(1,3))&np.isin(tag,(1,3))
    return as_code(np.where(valid,np.where(prior==tag,1,2),0))


def change(v,linked):
    prior=np.roll(v,1)
    ok=linked&(v>0)&(prior>0)
    return as_code(np.where(ok,np.where(v!=prior,1,2),0))


def sides_only(u,v):
    return as_code(np.where(u*v<0,1,np.where(u*v>0,2,0)))


def match_table(d,extra):
    with np.load(h.target(d["id"]),allow_pickle=False)as source:
        table={k:source[k]for k in h.TABLES}
    a=table["service"]; b=table["rally"]; w=table["winner"]
    if extra:
        with np.load(supplements.target(d["id"]),allow_pickle=False)as ext:
            supplements.immutable(a[:,-1],ext["tags"])
            supplements.immutable(b[:,-2:],ext["labels"])
            a[:,-1]=ext["tags"]
            b[:,-2:]=ext["labels"]
    if not all(np.isfinite(t).all()and t.shape==(d["counts"].get(k,0),len(h.TABLES[k].split()))
               for k,t in table.items()):
        raise ValueError("changed geometry")
    if len(a)and (not np.isin(a[:,1],(1,2)).all()or not np.isin(a[:,-2:],(0,4,5,6)).all()):
        raise ValueError("unknown serve labels")
    if len(b)and (not np.isin(b[:,-2],(0,1,2,3)).all()or not np.isin(b[:,-1],(0,7,8,9)).all()
                    or (b[b[:,-1]>0,1]!=2).any()or np.any(np.diff(b[:,0])<0)):
        raise ValueError("invalid human labels")
    if len(w)and not np.isin(w[:,-1],(1,2)).all():
        raise ValueError("unknown winner angle")
    return table


def inputs(docs):
    pieces=[];games=[]
    for d,extra in docs:
        table=match_table(d,extra)
        a=table["rally"];w=table["winner"]
        pieces.extend((a[:,[3,7]],a[:,[3,5]],w[:,[3,5]]))
        games.append(table)
    pairs=np.vstack(pieces)
    answers=run_js(pairs)
    if not np.array_equal(answers,current(*pairs.T)):
        raise ValueError("app direction changed")
    # A different batch layout cannot depend on adjacent shots or a later game.
    check=pairs[::-103]
    if not np.array_equal(run_js(check),answers[::-103]):
        raise ValueError("app batch order")
    start=0
    for table in games:
        for layer,k in (("app","rally"),("landing","rally"),("last","winner")):
            n=len(table[k])
            table[layer]=answers[start:start+n]
            start+=n
    if start!=len(answers):
        raise ValueError("unassigned production calls")
    return games,len(answers),len(check)


def category(truth,choices,mask,subsets=None):
    parts=dict(all=mask)
    if subsets:
        parts.update({k:mask&v for k,v in subsets.items()})
    y=as_code(truth)
    if not np.all(y[mask]>0)or any(len(q)!=len(y)for q in choices.values()):
        raise ValueError("ineligible reference labels")
    return {k:(y[s],{name:as_code(z[s])for name,z in choices.items()})for k,s in parts.items()}


def run(table,cuts):
    a,r,w=(table[k]for k in ("service","rally","winner"))
    zones=service(a[:,5],BODY,WIDE)
    in_scope=a[:,7]>0
    shared=in_scope&(a[:,8]>0)
    serves=dict(first=a[:,1]==1,second=a[:,1]==2,deuce=a[:,6]==1,ad=a[:,6]==-1)
    known=as_code(a[:,7]-3)
    outcome=dict(provider=category(known,dict(thirds=zones),in_scope,serves))
    outcome["service"]=category(a[:,8]-3,dict(thirds=zones,calibrated=service(a[:,5],*cuts["serve"]),
                                     source=known),shared,serves)
    reading=normalize(r[:,2],base(r))
    height=r[:,-1]>0
    target=sides(reading,CENTER)
    group=dict(receive=r[:,1]==2,third=r[:,1]==3,later=r[:,1]>3)
    named=r[:,-2]
    outcome["target"]=category(named,dict(bounce=sides(normalize(r[:,2],r[:,5]),CENTER),
        next=sides(normalize(r[:,2],r[:,7]),CENTER),baseline=target,
        adjusted=sides(reading,cuts["center"]),mirror=sides(-reading,CENTER)),named>0,group)
    outcome["depth"]=category(r[:,-1]-6,dict(next=depth(r[:,6]),bounce=depth(r[:,4])),height)
    good=adjacent(r)
    truth=course(named,good)
    angles=dict(app=table["app"],landing=table["landing"],projected=course(target,good),
                 signs=course(sides(reading,0),good))
    outcome["route"]=category(truth,angles,truth>0,dict(third=r[:,1]==3,later=r[:,1]>3))
    correct=change(truth,good)
    outcome["change"]=category(correct,{k:change(v,good)for k,v in angles.items()},correct>0)
    outcome["winner"]=category(w[:,-1],dict(landing=table["last"],sides=sides_only(w[:,3],w[:,5])),
                    np.ones(len(w),dtype=bool),dict(receive=w[:,1]==2,third=w[:,1]==3,later=w[:,1]>3))
    if tuple(outcome)!=TASKS:
        raise ValueError("lost court diagnostics")
    return outcome

