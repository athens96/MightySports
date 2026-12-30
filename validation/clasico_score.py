"""Check frozen application passes against the other provider's clock and identities."""
from __future__ import annotations

from collections import Counter,defaultdict
import statistics

from common import HERE,OUT,file_hash,guard,load,save
from fixture_sources import SB
from matchers import pair
from score_combinations import score as combinations
import clasico_replay as replay

TAG="clasico-results"
INDEX=SB/"matches/11/42.json"
SHARED={"2841":303596,"3442":303470}
HALVES=(1,2)
STOP={"Foul Committed","Foul Won","Half End","Offside","Shot","Miscontrol","Dispossessed",
      "Substitution","Injury Stoppage","Referee Ball-Drop","Out","Player Off","Player On"}
RESTARTS={"Throw-in","Free Kick","Goal Kick","Kick Off","Corner"}


def timestamp(row):
    h,m,s=row["timestamp"].split(":")
    return int(h)*3600+int(m)*60+float(s)


def club(name):
    return name.removeprefix("FC ")


def matches():
    schedules=load(INDEX)
    matches={}
    for key,fixture in replay.feed.games().items():
        row=[m for m in schedules if m["match_date"]==fixture["date_time"][:10]
             and all(m[a][a+"_name"]==club(fixture[a]["short_name"])for a in ("home_team","away_team"))]
        if len(row)>1:
            raise ValueError("ambiguous encounter")
        if row:
            matches[key]=row[0]
    if {k:v["match_id"]for k,v in matches.items()}!=SHARED:
        raise ValueError("different cross-provider population")
    return matches


def by_shirt(detail,key,teams):
    roster=replay.feed.roster(key,detail)
    side_by_name={club(detail[which+"_team"]["short_name"]):(s,detail[which+"_team"]["id"])
                  for s,which in zip(("H","A"),("home","away"),strict=True)}
    mapped={}
    shirts={}
    active=0
    if {r["team_name"]for r in teams}!=set(side_by_name) or len(teams)!=2:
        raise ValueError("lineup clubs")
    for team in teams:
        s,group=side_by_name[team["team_name"]]
        candidates=[p for p in detail["players"]if p["team_id"]==group]
        numbers={p["number"]:roster[p["trackable_object"]][0] for p in candidates}
        if len(numbers)!=len(candidates):
            raise ValueError("ambiguous shirt in tracking list")
        for p in team["lineup"]:
            if not p["positions"]:
                continue
            number=p["jersey_number"]
            if number not in numbers or p["player_id"] in mapped or (s,number)in shirts:
                raise ValueError("missing or reused shirt")
            mapped[p["player_id"]]=(s,numbers[number])
            shirts[s,number]=numbers[number]
            active+=1
    return mapped,active


def point(xy):
    if not xy or len(xy)<2:
        return None
    return [xy[0]*105/120,xy[1]*68/80]


def source(key,record):
    detail=load(replay.feed.HOME/"matches"/key/"match_data.json")
    ident=record["match_id"]
    lineup_path=SB/f"lineups/{ident}.json"
    event_path=SB/f"events/{ident}.json"
    participants,n=by_shirt(detail,key,load(lineup_path))
    scores=[record[s+"_score"]for s in ("home","away")]
    if [detail[s+"_team_score"]for s in ("home","away")]!=scores:
        raise ValueError("score discrepancy")
    data=load(event_path)
    ids={r["id"]:r for r in data}
    if len(ids)!=len(data) or any(j!=r["index"]for j,r in enumerate(data,1)):
        raise ValueError("invalid event order")
    raw=[]
    previous=None
    endpoints={}
    for e in data:
        kind=e["type"]["name"]
        if kind in STOP:
            previous=None
        if kind=="Half End":
            endpoints[e["period"]]=timestamp(e)
        if kind!="Pass":
            continue
        spec=e["pass"]
        outcome=spec.get("outcome",{}).get("name")
        side,sender=participants[e["player"]["id"]]
        if e["team"]["name"]!=club(detail["home_team" if side=="H"else "away_team"]["short_name"]):
            raise ValueError("sender team")
        start=timestamp(e)
        sent=dict(id=e["index"],scene=e["period"],side=side,track=sender,outcome=outcome,**{"from":start})
        if outcome is not None:
            previous=None
            raw.append(sent)
            continue
        receiver=spec["recipient"]["id"]
        dest,actor=participants[receiver]
        arrivals=[ids[link]for link in e.get("related_events",[])
                  if link in ids and ids[link]["type"]["name"]=="Ball Receipt*"]
        if len(arrivals)!=1 or dest!=side or actor==sender:
            raise ValueError("ambiguous release or reception")
        receipt=arrivals[0]
        if (receipt["period"]!=e["period"] or e["id"]not in receipt.get("related_events",[])
            or receipt["player"]["id"]!=receiver or receipt["team"]!=e["team"]):
            raise ValueError("unpaired receipt")
        stop=start+e["duration"]
        if not 0<=start<stop:
            raise ValueError("invalid pass length")
        typ=spec.get("type",{}).get("name")
        link=(previous and previous["possession"]==e["possession"] and previous["scene"]==e["period"])
        sent.update(other=actor,t=round(stop,7),receipt=timestamp(receipt),possession=e["possession"],
                    previous=previous["id"] if link else None,a=point(e.get("location")),b=point(spec.get("end_location")),
                    restart=typ in RESTARTS,height=spec["height"]["name"],pressure=bool(e.get("under_pressure")),
                    switch=bool(spec.get("switch")),cross=bool(spec.get("cross")))
        raw.append(sent)
        previous=sent
    return dict(source=ident,date=record["match_date"],score=scores,participants=n,
                signature=dict(events=file_hash(event_path),lineup=file_hash(lineup_path),fixture=file_hash(INDEX))),raw,endpoints


def align(pred,refs,tol=.6,*,offset=0,receipt=False,swap=False,release=False):
    """Positive offset shifts the reference times later. Both times must match."""
    rows=refs
    if offset or receipt or swap:
        rows=[]
        for r in refs:
            out=dict(r,t=(r["receipt"]if receipt else r["t"])+offset)
            out["from"]+=offset
            if swap:
                out["track"],out["other"]=r["other"],r["track"]
            rows.append(out)
    # A linked receipt clock may precede its pass. Keep it in the denominator,
    # but do not allow an impossible reference to match the alternative clock.
    if receipt:
        keep=[i for i,r in enumerate(rows) if r["t"]>=r["from"]]
        paired=pair(pred,[rows[i]for i in keep],tol=tol,times=("from","t"))
        return [(i,keep[j])for i,j in paired]
    return pair(pred,rows,tol=tol,times=("from",)if release else ("from","t"))


def shift(pred,refs):
    early=[p for p in pred if p["known"]<=600]
    targets=[r for r in refs if r["t"]<=600]
    match=align(early,targets,tol=3.)
    values=[early[i][k]-targets[j][k]for i,j in match for k in ("from","t")]
    return len(match),round(statistics.median(values),5) if len(match)>=12 else 0.


def after(pred,refs,delta):
    pred=[p for p in pred if p["from"]>=605]
    refs=[r for r in refs if r["from"]>=605]
    before={j for i,j in align(pred,refs)}
    after={j for i,j in align(pred,refs,offset=delta)}
    return dict(calls=len(pred),total=len(refs),before=len(before),after=len(after),
                gain=len(after-before),loss=len(before-after))


def contacts(calls,targets,match):
    touches=defaultdict(list)
    hit={j for i,j in match}
    for h,t,uid,known in calls:
        if known<=t:
            raise ValueError("future position")
        touches[h,uid].append(t)
    count=Counter(dict.fromkeys(("none","onlyFrom","onlyEnd","order","unlinked","hit"),0))
    for j,p in enumerate(targets):
        a=[t for t in touches[p["scene"],p["track"]]if abs(t-p["from"])<=.600001]
        b=[t for t in touches[p["scene"],p["other"]]if abs(t-p["t"])<=.600001]
        if not a or not b:
            label="onlyEnd"if b else "onlyFrom"if a else "none"
        elif min(a)>=max(b):
            label="order"
        else:
            label="hit"if j in hit else"unlinked"
        if (j in hit)!=(label=="hit"):
            raise ValueError("missing contact at a recovered endpoint")
        count[label]+=1
    return dict(count)


def category(p):
    yield p["side"]
    yield {"Ground Pass":"ground","Low Pass":"low","High Pass":"high"}[p["height"]]
    yield "restart"if p["restart"]else"moving"
    yield "pressure"if p["pressure"]else "open"
    if p["switch"]:
        yield "switch"
    if p["cross"]:
        yield "cross"


def breakdown(refs,found):
    result=defaultdict(lambda:dict(target=0,hit=0))
    for i,r in enumerate(refs):
        for k in category(r):
            result[k]["target"]+=1
            result[k]["hit"]+=i in found
    return dict(result)


def series(pred,refs,pairs,frames):
    """Use 5-minute bins by event beginning. Paired items can cross time boundaries."""
    last=max([frames/10]+[p["from"]for p in pred+refs])
    result=[]
    relaxed=align(pred,refs,3.)
    for minute in range(0,int(last/300)*5+1,5):
        lo,hi=minute*60,(minute+5)*60
        p={i for i,v in enumerate(pred) if lo<=v["from"]<hi}
        r={i for i,v in enumerate(refs) if lo<=v["from"]<hi}
        lag=[pred[i]["from"]-refs[j]["from"] for i,j in relaxed if j in r]
        result.append(dict(minute=minute,loose=len(lag),delta=round(statistics.median(lag),4)if lag else None,
                           calls=len(p),target=len(r),hitApp=sum(i in p for i,j in pairs),
                           hitRef=sum(j in r for i,j in pairs)))
    return result


def score(data,ref,delta,frame_count):
    pred=[p for p in data["events"] if p["type"]=="pass"]
    pairs=align(pred,ref)
    found={j for i,j in pairs}
    other={j for i,j in align(pred,ref,receipt=True)}
    card=combinations(ref,len(ref),data,data["cards"])
    if card["matches"]!=len(found):
        raise ValueError("different card score")
    card.pop("returns")
    delays=[p["known"]-p["t"]for p in pred]
    counts=dict(calls=len(pred),hit=len(pairs),target=len(ref),contacts=len(data["contacts"]),
           owners=data["owners"],frames=data["frames"],ball=data["ball"],
           release=len(align(pred,ref,release=True)),swap=len(align(pred,ref,swap=True)),
           tight=len(align(pred,ref,.3)),broad=len(align(pred,ref,1.)),
           shifted=len(align(pred,ref,offset=15)),receipt=len(other),
           gained=len(other-found),lost=len(found-other),lagMs=round(sum(delays)*1000,4))
    return dict(counts=counts,cards=card,late=after(pred,ref,delta),
                contacts=contacts(data["contacts"],ref,pairs),categories=breakdown(ref,found),
                windows=series(pred,ref,pairs,frame_count)),found


def check_half(raw,part,finish):
    h=part["half"]
    passes=[r for r in raw if r["scene"]==h]
    ref=[r for r in passes if r["outcome"]is None]
    if any(r["other"]<=0 for r in ref):
        raise ValueError("bad target")
    diff=[abs(r["t"]-r["receipt"])for r in ref]
    five=[p for p in part["methods"]["five"]["events"]if p["type"]=="pass"]
    n,delta=shift(five,ref)
    result=dict(half=h,frames=part["frames"],lastTick=round((part["frames"]-1)/10,3),
            end=finish,attempts=len(passes),completed=len(ref),incomplete=len(passes)-len(ref),
            receipt10=sum(v>.01 for v in diff),receipt100=sum(v>.10 for v in diff),
            backwards=sum(r["receipt"]<r["from"]for r in ref),
            maxReceipt=round(max(diff),7),early=n,shift=delta,methods={})
    hits={}
    for k,d in part["methods"].items():
        result["methods"][k],hits[k]=score(d,ref,delta,part["frames"])
    for k,item in result["methods"].items():
        item["comparisons"]={name:dict(shared=len(hits[k]&hits[name]),
                       gain=len(hits[k]-hits[name]),loss=len(hits[name]-hits[k]))
                      for name in ("ten","five","wide")}
    return result


def check_game(key,match):
    record=load(OUT/replay.TAG/(key+".json"))
    sourcefile=replay.FOLDER/(key+".json")
    if file_hash(sourcefile)!=record["sha256"]:
        raise ValueError("changed predictions")
    frozen=load(sourcefile)
    if frozen["signature"]!=record["signature"]:
        raise ValueError("changed inputs")
    meta,passes,endpoints=source(key,match)
    return dict(game=key,title=frozen["title"],**meta,prediction=record["sha256"],
               halves=[check_half(passes,part,endpoints[part["half"]])for part in frozen["halves"]])


def main():
    code=guard(TAG,[HERE/k for k in ("clasico_score.py","clasico_replay.py","CLASICO.md","matchers.py",
                 "score_combinations.py","COMBINATIONS.md","fixture_sources.py")])
    for key,m in matches().items():
        q=check_game(key,m)
        save(OUT/TAG/(key+".json"),dict(code=code,**q))
        print(key,q["score"],[r["completed"]for r in q["halves"]],flush=True)


if __name__=="__main__":
    main()

