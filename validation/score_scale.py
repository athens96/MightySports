"""Private reference join for the four basketball size variants and E-BARD."""
from __future__ import annotations

import argparse
from collections import Counter,defaultdict
import json
import math
from zipfile import ZipFile

import numpy as np
from scipy.optimize import linear_sum_assignment

from basket_scale import KEY,DATA,SHA,STUDIES,CELLS,ebi_names
from common import HERE,OUT,CACHE,file_hash,load,save,guard,rates
import score_close
import size_gate

TAG="basket-resolution"
SEEN=STUDIES[:2]
NBA=STUDIES[2:]


def abox(x,y,w,h):
    assert 0<w<=1281 and 0<=h<=721 and -1<x<x+w<=1281 and -1<y<=y+h<=721
    return [x,y,x+w,y+h]


def ebi_source():
    """Use the COCO split names and match the YOLO annotations by exact image basename."""
    assert file_hash(DATA)==SHA
    refs={};seen=set();crc=set()
    types=Counter()
    zero=[]
    with ZipFile(DATA)as z:
        assert len(z.infolist())==len(set(z.namelist()))
        for key in NBA:
            d=json.loads(z.read(f"coco/{key}/_annotations.coco.json"))
            names=ebi_names(z,key)
            files={i["id"]:i["file_name"]for i in d["images"]}
            assert len(names)==len(files)==len(d["images"])and sorted(files.values())==names
            assert all((q["width"],q["height"])==(1280,720)for q in d["images"])
            assert not seen.intersection(names)
            seen.update(names)
            assert {c["id"]:c["name"]for c in d["categories"]}=={0:"basketball",1:"hoop",2:"player",3:"referee"}
            labels=defaultdict(list)
            for a in d["annotations"]:
                assert not a["iscrowd"]
                cat=a["category_id"]
                types[cat]+=1
                labels[files[a["image_id"]]].append((cat,abox(*a["bbox"])))
            yroot="yolo/"+("val"if key=="valid"else key)
            out={}
            for name in names:
                img=z.getinfo(f"coco/{key}/{name}")
                clone=z.getinfo(f"{yroot}/images/{name}")
                identity=(img.file_size,img.CRC)
                assert identity==(clone.file_size,clone.CRC) and identity not in crc
                assert z.read(img)==z.read(clone)
                crc.add(identity)
                ylabels=[]
                for raw in z.read(f"{yroot}/labels/{name[:-4]}.txt").splitlines():
                    if not raw.strip():
                        continue
                    c,x,y,w,h=map(float,raw.split())
                    ylabels.append((c,abox((x-w/2)*1280,(y-h/2)*720,w*1280,h*720)))
                for c,box in labels[name]:
                    k=next(i for i,(tag,target)in enumerate(ylabels)
                            if c==tag and all(abs(x-y)<=1e-6 for x,y in zip(box,target)))
                    ylabels.pop(k)
                assert not ylabels
                balls=[b for c,b in labels[name]if c==0]
                people=[b for c,b in labels[name]if c==2 and b[3]>b[1]]
                zero.extend((key,name,c)for c,b in labels[name]if b[3]==b[1])
                out[name]=dict(group=name.rsplit("_",1)[0],balls=balls,people=people,
                               officials=[b for c,b in labels[name]if c==3])
            refs[key]=out
    assert zero==[('train','was-vs-mil-0022400382_005905.jpg',2)]
    assert types=={0:1496,1:1565,2:15296,3:3853}
    games={k:{r["group"]for r in v.values()}for k,v in refs.items()}
    assert len(set.union(*games.values()))==60 and all(games[k]<=games["train"]for k in NBA)
    return refs


def iou(a,b):
    width=max(0,min(a[2],b[2])-max(a[0],b[0]))
    height=max(0,min(a[3],b[3])-max(a[1],b[1]))
    inter=width*height
    area=lambda z:(z[2]-z[0])*(z[3]-z[1])
    return inter/(area(a)+area(b)-inter)


def pair(outputs,reference):
    if not outputs or not reference:
        return set()
    values=np.array([[iou(a,b)for b in reference]for a in outputs])
    # First maximize the number of eligible pairs. Then prefer tighter overlap.
    gain=(values>=.5).astype(float)*(1+min(values.shape))+values
    rows,cols=linear_sum_assignment(gain,maximize=True)
    return {int(i)for i,j in zip(rows,cols)if values[i,j]>=.5}


def players(seen,truth):
    boxes=[]
    for x in seen:
        left=(x["u"]-x["w"]/2)*1280
        boxes.append([left,(x["v"]-x["h"])*720,left+x["w"]*1280,x["v"]*720])
    linked=pair(boxes,truth["people"])
    officials=pair([x for i,x in enumerate(boxes)if i not in linked],truth["officials"])
    return dict(tp=len(linked),pred=len(boxes),ref=len(truth["people"]),official=len(officials))


def inside(box,x,y):
    return box[0]<=x<=box[2]and box[1]<=y<=box[3]


def inspect(doc,truth,key):
    w,h=doc["w"],doc["h"]
    name=doc["name"]
    ebi=key in NBA
    if key=="remote":
        assert (w,h)==(truth["w"],truth["h"])
        n=int(truth["visible"])
        group=str(truth["game"])
        def hit(x,y):
            return bool(n and math.hypot(x-truth["u"],y-truth["v"])<=12)
        large=None
    else:
        balls=truth["balls"]if ebi else ([truth["box"]]if truth["box"]else[])
        n=len(balls)
        group=truth["group"]
        def hit(x,y):
            return any(inside(b,x,y)for b in balls)
        large=any(max(b[2]-b[0],b[3]-b[1])>max(w,h)*.09 for b in balls)if n else None
    row=dict(name=name,group=group,balls=n,large=large,cells={})
    if ebi:
        row.update(inBody=any(inside(p,(b[0]+b[2])/2,(b[1]+b[3])/2)for b in balls for p in truth["people"]),
                   people={k:players(doc["tracks"][k],truth)for k in ("auto","detail")})
    for cell in (*CELLS,"detail")if ebi else CELLS:
        data=doc[cell]
        mark=data["ball"]
        found=bool(mark and hit(mark["u"]*w,mark["v"]*h))
        result=dict(hit=found,call=bool(mark),status=data["status"])
        if cell!="detail":
            proposals=data["candidates"]
            ok=[valid for u,v,score,valid in proposals if hit(u*w,v*h)]
            result.update(candidate=bool(ok),sized=any(ok),offers=len(proposals))
            if found:
                assert result["sized"]and mark["source"]=="yolox"
        row["cells"][cell]=result
    if ebi:
        tracks=doc["tracks"]["auto"]
    else:
        gate=load(CACHE/size_gate.KEY/key/(name.replace("/","_")+".json"))
        assert gate["name"]==name and len(gate["heights"])==doc["auto"]["people"]
        tracks=[dict(h=x)for x in gate["heights"]]
    row["added"]=size_gate.selected(tracks)
    row["cells"]["limited"]=row["cells"]["joined"if row["added"]else"auto"]
    return row


def compare(rows,k):
    results=[r["cells"][k]for r in rows]
    hits=sum(r["hit"]for r in results)
    calls=sum(r["call"]for r in results)
    matched=sum(r["balls"]>0 for r in rows)
    count=sum(r["balls"]for r in rows)
    v=rates(hits,calls,matched)
    dif=Counter((r["cells"]["auto"]["hit"],r["cells"][k]["hit"])for r in rows)
    out=dict(**v,object=rates(hits,calls,count),unlabelled=sum(r["balls"]==0 and r["cells"][k]["call"]for r in rows),
             gain=dif[False,True],loss=dif[True,False],sameHit=dif[True,True],
             status=dict(Counter(q["status"]for q in results)))
    if k!="detail":
        out.update({f:sum(q[f]for q in results)for f in ("candidate","sized","offers")})
        assert out["candidate"]>=out["sized"]>=hits
    return out


def summarize(rows,cells):
    out=dict(n=len(rows),added=sum(q["added"]for q in rows),groups=len({r["group"]for r in rows}),
             multi=sum(q["balls"]>1 for q in rows),cells={k:compare(rows,k)for k in cells})
    if "detail"in cells:
        people={}
        for k in ("auto","detail"):
            a=[r["people"][k]for r in rows]
            people[k]=dict(**rates(*(sum(q[j]for q in a)for j in ("tp","pred","ref"))),
                           official=sum(q["official"]for q in a))
        out["players"]=people
    return out


def evaluate(key,refs=None):
    folder=CACHE/KEY/key
    if key in NBA:
        truth=refs[key]
    elif key=="near":
        truth=score_close.reference()
    else:
        truth={str(r["stamp"]):r for r in load(CACHE/"instant-reference.json")}
    assert len(truth)==len(list(folder.glob("*.json")))
    rows=[]
    for name,ref in sorted(truth.items()):
        d=load(folder/(name.replace("/","_")+".json"))
        assert d["name"]==name
        rows.append(inspect(d,ref,key))
    cells=tuple(rows[0]["cells"])
    q=summarize(rows,cells)
    if key!="remote":
        q["size"]={k:summarize([r for r in rows if r["large"]is v],cells)
                   for k,v in (("small",False),("large",True))}
    if key in NBA:
        q["overlap"]={k:summarize([r for r in rows if r["balls"]and r["inBody"]is v],cells)
                      for k,v in (("in",True),("out",False))}
    if key in SEEN:
        prior=load(OUT/score_close.TAG/(key+".json"))["rows"]
        for before,now in zip(prior,rows,strict=True):
            assert before["name"]==now["name"]
            for k in ("auto","expanded"):
                for field in ("hit","call","status"):
                    assert before["modes"][k][field]==now["cells"][k][field]
    return dict(source=key,summary=q,rows=rows)


def collect():
    return {k:load(OUT/TAG/f"{k}.json")["summary"]for k in STUDIES}


def csv_rows():
    for key in STUDIES:
        for q in load(OUT/TAG/f"{key}.json")["rows"]:
            out=dict(source=key,frame_id=q["name"],group=q["group"],ball_count=q["balls"],large=q["large"],
                     extra_for_large_player=q["added"],ball_over_player=q.get("inBody"))
            for name,r in q["cells"].items():
                out.update({name+"_"+k:v for k,v in r.items()})
            for name,r in q.get("people",{}).items():
                out.update({name+"_player_"+k:v for k,v in r.items()})
            yield out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--part",choices=STUDIES,nargs="+",default=STUDIES)
    args=p.parse_args()
    guard(TAG,[HERE/"SCALE.md",HERE/"SIZE_GATE.md",HERE/"size_gate.py",HERE/"basket_scale.py",HERE/"score_scale.py",HERE/"score_close.py"])
    refs=ebi_source()if set(args.part).intersection(NBA)else None
    for key in args.part:
        record=evaluate(key,refs)
        save(OUT/TAG/f"{key}.json",record)
        q=record["summary"]
        print(key,q["n"],q["groups"],[(s,r["tp"],r["pred"],r["ref"])for s,r in q["cells"].items()],
              q.get("players",{}),flush=True)


if __name__=="__main__":
    main()
