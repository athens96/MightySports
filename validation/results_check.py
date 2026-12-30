"""Recompute leading published results and per-unit variation from the exported CSV files.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

import argparse
from collections import Counter,defaultdict
import csv
import json
import re
from pathlib import Path
import statistics
import sys

BASE=Path(__file__).resolve().parents[1]/"reports"/"real-validation"
TOPICS=("football","other")
NAMES={"football":"축구","basketball":"농구","baseball":"야구","tennis":"테니스"}
COLUMN=("hit","reported","target")
NOTICE='The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".'


def check(condition,message):
    if not condition:
        raise ValueError(message)


def ratio(a,b):
    return round(a/b,8) if b else None


def count(v):
    check(isinstance(v,str)and v.isascii()and v.isdecimal(),"invalid count "+repr(v))
    return int(v)


def convert(row,fields):
    return tuple(count(row[k])for k in fields)


def read_csv(path):
    with path.open(encoding="utf-8-sig",newline="")as inp:
        data=csv.DictReader(inp,strict=True)
        keys=data.fieldnames
        check(keys and len(set(keys))==len(keys)and all(keys),"empty or duplicate headers in "+path.name)
        for seq,row in enumerate(data,2):
            check(len(row)==len(keys)and None not in row and None not in row.values(),
                  f"incomplete row {seq} in {path.name}")
            yield row


def ensure_unique(rows,keys,where):
    values={tuple(q[k]for k in keys)for q in rows}
    check(len(values)==len(rows)and all(all(key)for key in values),"duplicate or empty key in "+where)


def summary(entries,kind):
    check(bool(entries),"empty comparison")
    for q in entries:
        hit,emitted,total=(q[k]for k in COLUMN)
        check(all(type(v)is int for v in (hit,emitted,total)) and 0<=hit<=min(emitted,total)
              and (kind=="detection" or emitted<=total),"impossible comparison for "+q["unit"])
    correct,shown,denom=(sum(q[k]for q in entries)for k in COLUMN)
    check(denom>0,"nothing to compare")
    rates=[q["hit"]/q["target"]for q in entries if q["target"]]
    omitted=[(correct-q["hit"])/(denom-q["target"])for q in entries if q["target"]<denom]
    # A zero-reference unit counts for false positives, never for a made-up zero rate.
    return dict(hit=correct,reported=shown,target=denom,units=len(entries),valid=len(rates),
                ratio=ratio(correct,denom),conditional=ratio(correct,shown),
                coverage=ratio(shown,denom) if kind!="detection" else None,
                low=round(min(rates),8),median=round(statistics.median(rates),8),high=round(max(rates),8),
                withoutLow=round(min(omitted),8) if omitted else None,
                withoutHigh=round(max(omitted),8) if omitted else None)


def combined(cases):
    fields=defaultdict(lambda:[0,0,0])
    for key,a,b,c in cases:
        check(key and type(key)is str,"unknown reporting unit")
        fields[key][0]+=a
        fields[key][1]+=b
        fields[key][2]+=c
    return [dict(unit=key,**dict(zip(COLUMN,v)))for key,v in sorted(fields.items())]


def rates(row,prefix):
    fields=[prefix+k for k in ("tp","pred","ref")]
    hit,pred,ref=convert(row,fields)
    check(hit<=min(pred,ref),"bad detection counts "+prefix)
    for label,value in (("fp",pred-hit),("fn",ref-hit)):
        if prefix+label in row:
            check(count(row[prefix+label])==value,"inconsistent "+prefix+label)
    for name,a,b in (("precision",hit,pred),("recall",hit,ref),("f1",2*hit,pred+ref)):
        key=prefix+name
        if key not in row:
            continue
        check((b and abs(float(row[key])-a/b)<.000001)or(not b and row[key]==""),
              "inconsistent "+key)
    return hit,pred,ref


def eligible_games(row,clubs):
    pair=clubs[row]
    check(len(pair)==2,"missing club in "+row)
    return {game for game,sides in clubs.items()if pair.isdisjoint(sides)}


def partition(fit,calibration,eligible):
    train,held=fit.split(),calibration.split()
    check(len(set(train+held))==len(train)+len(held) and set(train+held)==eligible,
          "training and validation clubs do not match the exclusions")


def cover_counts(row,match):
    tp,fp,met,held_tp,held_fp,total,correct=convert(row,(
        "tp","fp","met","heldCorrect","heldFalse","answered","equal"))
    truth,false,yes,no,answered,opportunities=convert(match,(
        "tp","fp","correctAdjust","wrongAdjust","answered","opportunities"))
    check((tp+fp,tp+held_tp,fp+held_fp)==(met,truth,false),"bad retained cover calls")
    check((met+yes+no,tp+yes,total+held_tp+held_fp)==(total,correct,answered)
          and answered<=opportunities,"cover decisions differ")
    return correct,total,opportunities


def pass_clock_counts(row,original,half):
    hit,calls,target,gain,loss,shared=convert(row,("hit","calls","target","gain","loss","shared"))
    check(hit==shared+gain and shared+loss==count(original["hit"]),"pass recovery counts")
    check(hit<=min(calls,target) and calls==count(original["calls"]) and
          target==count(original["target"])==count(half["completed"]),"changed pass population")
    check((row["date"],row["source"])==(half["date"],half["source"]),"crossed fixtures")
    return hit,calls,target


def numeric_spacing(v,field,metric):
    """Decide numeric cutoffs before rounding values for the presentation."""
    raw = v[field+metric.title()]
    members = count(v[field+"N"])
    cap,minimum,limit = (105,5,30) if metric=="depth" else (68,4,36)
    check((not raw)==(members<minimum),"missing span or below minimum")
    if not raw:
        return "U",members,None
    x=float(raw)
    check(0<=x<=cap+1e-7,"outside playing area")
    error=x>limit if metric=="depth" else x<limit
    return "Y" if error else "N",members,round(x,4)


def compare_spans(base,candidate,gate,probes):
    """Classify every alert on the old trigger clock, then intersect interval IDs."""
    changes=Counter()
    truth=base["reference"]
    cuts=base["cuts"]
    def triggered(label):
        active=[c=="Y"for c in label]
        return [v and (cuts[i]=="1"or not active[i-1])for i,v in enumerate(active)]
    before=triggered(base["now"])
    after=triggered(candidate[gate])
    for k,v in enumerate(truth):
        label=dict(Y="true",N="false",U="open")[v]
        if before[k]:
            changes[label+"Base"]+=1
            if after[k]:
                message="Shared"
            else:
                message=dict(N="Normal",U="Held",Y="Continued")[candidate[gate][k]]
            changes[label+message]+=1
            if v=="N":
                for method,path in probes.items():
                    changes[method+dict(Y="Alert",U="Held",N="Normal")[path[k]]]+=1
        elif after[k]:
            changes[label+"Extra"]+=1
    for interval in re.finditer("Y{3,}",truth):
        a,b=interval.span()
        for label,left,right in (("found","Y"in base["now"][a:b],"Y"in candidate[gate][a:b]),
                                 ("started",any(before[a:b]),any(after[a:b]))):
            changes[label+("Neither","OnlyNext","OnlyBase","Both")[2*left+right]]+=1
    return changes


def recompute_alerts(ref,observed,cuts):
    """Re-derive sustained windows and first alerts using runs in exported text."""
    check(len(ref)==len(observed)==len(cuts)==60 and set(ref+observed)<=set("YNU")
          and set(cuts)<=set("10") and cuts[0]=="1","invalid half-second record")
    starts = {i for i,z in enumerate(observed) if z=="Y" and (cuts[i]=="1" or observed[i-1]!="Y")}
    def times(truth,signal):
        return sum(a==truth and b==signal for a,b in zip(ref,observed))
    summary = dict(samples=len(ref),active=ref.count("Y"),normal=ref.count("N"),unknown=ref.count("U"),
        alerts=observed.count("Y"),withheld=observed.count("U"),correct=times("Y","Y"),
        wrong=times("N","Y"),unscored=times("U","Y"),quiet=times("N","N"),
        missed=times("Y","N"),lost=times("Y","U"),trueStart=sum(ref[i]=="Y"for i in starts),
        falseStart=sum(ref[i]=="N"for i in starts),openStart=sum(ref[i]=="U"for i in starts))
    segments = list(re.finditer("Y{3,}",ref))
    first = []
    new = []
    carried = 0
    for segment in segments:
        lower,upper=segment.span()
        delay = observed[lower:upper].find("Y")
        if delay>=0:
            first.append(delay)
            carried+=int(delay==0 and lower not in starts)
        actual = starts.intersection(range(lower,upper))
        if actual:
            new.append(min(actual)-lower)
    summary.update(episodes=len(segments),found=len(first),initiated=len(new),carried=carried,
           prompt=sum(v<=2 for v in first),initiatedSoon=sum(v<=2 for v in new),
           delaySteps=sum(first),initSteps=sum(new))
    return summary,first


def flatten_counts(record):
    result={}
    for k,v in record.items():
        if type(v) is dict:
            result.update({k+"_"+j:n for j,n in v.items()})
        else:
            result[k]=v
    return result


def check_jersey(v):
    check(v["linked"]<=v["seen"]<=v["numbers"]<=v["tracks"] and
          v["height"]<=v["seen"] and v["hint_withSide"]<=v["hint_right"],"jersey visibility")
    for p in ("single_","hint_"):
        def f(k):
            return v[p+k]
        check(f("total")==sum(f(k)for k in ("right","wrong","unlinked","mixed","unlabeled")) and
              f("rightTall")<=min(v["height"],f("rightTracks")) and
              f("rightTracks")<=min(f("right"),f("reached")) and
              f("reached")<=min(v["linked"],f("rightTracks")+f("wrong")),"jersey verdict accounting")


def check_link_times(pair, anchor):
    """Reconcile the common opportunities and the two nested decisions for each person."""
    standard, detail = pair["standard"], pair["detail"]
    for row in (standard,detail):
        last = 0
        for t in (2,5,10,20,30):
            found = row["clock_sec"+str(t)]
            check(last<=found and ((row["clock_byEvent"]>=found if anchor>=t else True) and
                  (row["clock_byEvent"]<=found if anchor<=t else True)), "jersey cutoff order")
            last = found
        check(last==row["hint_rightTracks"]==row["clock_first"]+row["clock_recovered"] and
              row["clock_recovered"]<=row["hint_wrong"] and
              row["clock_stable"]<=row["clock_attached"]<=row["clock_timely"]<=
              row["clock_retrospective"]<=min(last,row["clock_present"]) and
              row["clock_timely"]<=row["clock_byEvent"] and row["clock_present"]<=row["numbers"],
              "jersey action nesting")
    for union,shared,field in (("numbers","clock_sharedEnd","clock_sec30"),
                               ("clock_present","clock_sharedStable","clock_stable")):
        check(standard[union]==detail[union] and standard[shared]==detail[shared] and
              standard[shared]<=min(standard[field],detail[field]) and
              standard[field]+detail[field]-standard[shared]<=standard[union],"jersey paired counts")
    check(standard["clock_sharedStable"]<=standard["clock_sharedEnd"],"jersey common confirmations")


def video_controls(labels,modes):
    """Reconstruct the exposure and fixed-time controls without the scanner."""
    categories={"Corner":"corner","Kick-off":"start","Direct free-kick":"restart",
                "Penalty":"penalty","Clearance":"clear"}
    limits=(500,2000,5000)
    trials=defaultdict(Counter)
    for movie in labels:
        action=categories.get(movie["action"],"other")
        scored=action not in ("clear","other")
        check(not scored or movie["shown"]=="1","unseen restart anchor")
        mark=round(1000*float(movie["anchor"]))
        for mode in modes:
            rate={"standard":6,"fallback":6,"detail":10}[mode]
            # 25 original frames per second. Sample from the last frame at or before each request.
            delays=[abs(((1000*i//rate)//40)*40-mark) for i in range(30*rate)]
            for w in limits:
                exposed=sum(t<=w for t in delays)
                for group in (movie["split"],"all"):
                    for label in ((action,"total") if scored else (action,)):
                        trials[group,mode,label,w].update(n=1,examined=len(delays),clock=exposed,
                                                        sham=int(abs(mark-6500)<=w))
    return trials


class Tables:
    def __init__(self,folder,document):
        self.folder=folder
        self.index=document["files"]
        self.doc=document
        self.loaded={}
        self.out={k:{}for k in TOPICS}

    def has(self,name):
        return name+".csv" in self.index

    def read(self,name):
        if name not in self.loaded:
            path=self.folder/(name+".csv")
            records=list(read_csv(path))
            check(len(records)==self.index[path.name],"size mismatch "+name)
            self.loaded[name]=records
        return self.loaded[name]

    def select(self,filename,rule):
        rows=[r for r in self.read(filename)if rule(r)]
        check(rows,"no rows in "+filename)
        return rows

    def add(self,topic,identifier,sport,title,setting,source,route,level,cases,
            expected=None,kind="detection",units=None):
        check(identifier not in self.out[topic],"duplicate result key")
        data=combined(cases)
        result=summary(data,kind)
        if expected is not None:
            totals=tuple(result[k] for k in COLUMN)
            check(totals==expected,f"{identifier} differs from independent summary {totals} / {expected}")
        check(units is None or result["units"]==units,f"different units {identifier}")
        self.out[topic][identifier]=dict(sport=sport,title=title,setting=setting,kind=kind,
            source=source+".csv",route=route,level=level,values=data,**result)

    def detect(self,topic,key,sport,title,setting,name,route,level,rows,column,fields,prefix,reference,units):
        ensure_unique(rows,fields,name)
        expected=None if reference is None else tuple(reference[v]for v in ("tp","pred","ref"))
        self.add(topic,key,sport,title,setting,name,route,level,
                 ((r[column],*rates(r,prefix))for r in rows),expected,units=units)

    def tactics(self):
        f=self.doc["football"]
        all_rows=self.read("football")
        ensure_unique(all_rows,["key","tag"],"football")
        check(len({r["key"]for r in all_rows})==f["games"],"different number of matches")
        groups=(("skill-10-observed","A리그 · 감지 10Hz","pass",20),
                ("skill-5-observed","A리그 · 감지 5Hz","pass5",20),
                ("skill-10-all","A리그 · 추정 포함 10Hz","passAll",20),
                ("dfl-10-all","분데스리가 · 10Hz","dfl",7),
                ("metrica-10-all","Metrica 3차전 · 10Hz","metrica",1))
        for tag,setting,key,n in groups:
            selected=self.select("football",lambda r:r["tag"]==tag)
            ref=f["groups"][tag]
            self.detect("football",key,"football","완료 패스",setting,"football","football?tab=event",
                "경기",selected,"key",["key"],"pass_",ref["summary"],n)
            if key=="pass":
                for extra,label in (("recovery","공 회수"),("wing","오버랩·언더랩")):
                    self.detect("football",extra,"football",label,setting,"football","football?tab=event",
                        "경기",selected,"key",["key"],extra+"_",ref[extra],n)
        for kind,title in (("support","동료 지원"),("wide","공격 폭"),("press","협력 압박"),("compact","수비 간격")):
            rows=self.select("plans",lambda r:r["rule"]==kind and r["mode"]=="observed" and r["hz"]=="10")
            ensure_unique(rows,["key"],kind)
            for row in rows:
                tp,tn,fp,fn=convert(row,["tp","tn","fp","fn"])
                same,shown,total=convert(row,["equal","answered","total"])
                check((tp+tn,tp+tn+fp+fn)==(same,shown) and shown<=total,"missing plan outcomes")
                check(count(row["pendingMet"])+count(row["pendingAdjust"])==total-shown,"pending plan outcomes")
            columns=("equal","answered","total")
            reference=self.doc["plans"]["10"]["tables"][kind]["observed"]
            self.add("football",kind,"football",title,"A리그 · 매초 좌표 조건 대조","plans","football?tab=plan",
                     "경기",((r["key"],*convert(r,columns))for r in rows),
                     tuple(reference[k]for k in columns),"decision",20)
        if self.has("posture-stream"):
            for method,tag,label in (("app","10-seen","shortlist"),("app","5-seen","shortlist5"),
                                     ("safe","10-seen","shoulder")):
                events=self.select("posture-stream",lambda r:r["mode"]==tag and r["method"]==method
                                   and r["policy"]=="always")
                ensure_unique(events,["game"],"posture-stream")
                cols=("any","linked","successful")
                for r in events:
                    leads=sum(count(r["ahead"+str(k)])for k in range(200,1001,100))
                    check(leads==count(r["any"])<=count(r["three"])<=count(r["n"]),"lead mismatch")
                use_pose=method=="safe"
                reference=[g["modes"][tag]for g in f["posture"]["feed"]if not use_pose or g["pose"]]
                policies=[r["policies"]["always"]for r in reference]
                target=(sum(q["methods"][method]["any"] for q in policies),sum(q["linked"]for q in policies),
                        sum(q["successful"]for q in reference))
                population="both" if use_pose else "all"
                self.add("football",label,"football","전달 전 상위 세 명",
                     "어깨 결합 실험 · 두 경기"if use_pose else "앱 순서 · "+tag.split("-")[0]+"Hz 감지",
                     "posture-stream",f"football?tab=posture&view=feed&series={population}&mode={tag}",
                     "경기",((r["game"],*convert(r,cols))for r in events),target,"candidate",2 if use_pose else 20)
        if self.has("athlete-features"):
            rows=self.select("athlete-features",lambda r:r["hz"]=="10" and r["role"]!="gk" and float(r["minutes"])>60)
            ensure_unique(rows,["identity","mode","match"],"athlete-features")
            pairs=defaultdict(dict)
            for r in rows:
                areas=convert(r,["left","centre","right"])
                winner="" if areas.count(max(areas))>1 else str(areas.index(max(areas)))
                check(r["lead"]==winner and sum(areas)==count(r["visible"]),"peak lane differs")
                pairs[r["match"],r["identity"]][r["mode"]]=winner
            units=[]
            for (game,_),pair in pairs.items():
                active=bool(pair["seen"] and pair["whole"])
                units.append((game,int(active and pair["seen"]==pair["whole"]),int(active),1))
            check(len(rows)==2*len(units),"shifted subject count")
            ref,=[q for q in f["features"]["main"]if q["hz"]=="10"and q["group"]=="field"]
            self.add("football","zone","football","주 활동 구역","필드 선수 · 60분 초과","athlete-features",
                "football?tab=features","경기",units,(ref["same"],ref["known"],ref["rows"]),"decision",20)


    def pass_variants(self):
        f=self.doc["football"]
        if not self.has("clock-diagnostics"):
            return
        for key,group,method,label,pair in (
                ("wide10","seen","wide","10Hz · 반경 1.55m",0),
                ("tight5","seen","firstNear","5Hz · 반경 0.85m",1),
                ("ends10","seenEnds","native","앱 10Hz",2),
                ("ends5","seenEnds","first","앱 5Hz",2),
                ("endsLong","seenEnds","long","실험 10Hz · 1.55m · 앞뒤 각 0.2초",4)):
            src="speed-diagnostics" if method=="long" else "clock-diagnostics"
            if not self.has(src):
                continue
            methods=f["motion"]if method=="long" else f["clocks"]["groups"]
            ref=methods[group]["methods"][method]["score"]
            items=self.select(src,lambda q:q["arm"]==group and q["method"]==method)
            desc="패스 양 끝 일치" if group=="seenEnds" else "패스 출발 일치"
            self.detect("football",key,"football",desc,"A리그 · "+label,src,
                f"football?tab=clocks&origin={group}&compare={pair}","경기",items,"key",["key"],"",ref,20)
            if key in ("ends10","ends5"):
                paired=self.out["football"]["pass" if key=="ends10" else "pass5"]["values"]
                check(all(a["unit"]==b["unit"] and a["reported"]==b["reported"] and
                         a["target"]<=b["target"] for a,b in zip(self.out["football"][key]["values"],paired)),
                      "pass endpoint comparison changed calls")

    def coverage(self):
        f=self.doc["football"]
        if not self.has("cover-clubs"):
            return
        meta=self.select("cover-clubs",lambda r:r["hz"]=="10")
        ensure_unique(meta,["game"],"cover-clubs")
        matches={row["game"]:row for row in meta}
        clubs={game:set(r["clubs"].split())for game,r in matches.items()}
        for game,row in matches.items():
            partition(row["training"],"",eligible_games(game,clubs))
        selected=self.select("cover-conditions",lambda q:q["hz"]=="10"and q["rule"]in ("native","memory90"))
        ensure_unique(selected,["game","rule"],"cover-conditions")
        grouped=defaultdict(list)
        for row in selected:
            game=row["game"]
            grouped[row["rule"]].append((game,*cover_counts(row,matches[game])))
        check(combined(grouped["native"])==self.out["football"]["compact"]["values"],
              "cover comparison differs from original plan")
        units=f["cover"]["10"]["A"]
        target=tuple(sum(q["rules"]["memory90"][k]for q in units)for k in ("equal","answered"))+(
                     sum(q["counts"]["opportunities"]for q in units),)
        self.add("football","cover90","football","수비 간격","A리그 · 2초 이력으로 충족 보류",
            "cover-conditions","football?tab=cover&view=decision&rule=memory90","경기",
            grouped["memory90"],target,"decision",20)
        for hz in ("10","5"):
            parts=self.select("cover-europe",lambda r:r["hz"]==hz)
            ensure_unique(parts,["game","half"],"cover-europe")
            check(len(parts)==18 and all(r["half"]in ("1","2")for r in parts),"missing periods")
            for row in parts:
                hit,reported,target,overlap,extra,missed=convert(row,["id_owner_"+k for k in
                    ("hit","issued","target","overlap","appOnly","sourceOnly")])
                check(hit<=overlap and overlap+extra==reported and overlap+missed==target,
                      "European ownership pairs")
            values=[(r["game"],*convert(r,("id_owner_hit","id_owner_overlap","id_owner_target")))for r in parts]
            refs=[q["id"]["owner"]for g in f["cover"][hz]["EU"]for q in g["halves"]]
            totals=tuple(sum(q[k]for q in refs)for k in ("hit","overlap","target"))
            self.add("football","euro"+hz,"football","공 소유자 일치","유럽 · ID 확인 · "+hz+"Hz",
                "cover-europe","football?tab=cover&view=owner&hz="+hz,"경기",values,totals,"decision",9)
        if not self.has("attack-matches"):
            return
        for task,label in (("counter","역습"),("direct","직선 전개")):
            alarms=self.select("attack-matches",lambda r:r["task"]==task and r["model"]=="context"and
                               r["setting"]=="balanced")
            for q in alarms:
                check(set(q["same_teams"].split())==clubs[q["test"]] and len(q["calibration"].split())==3,
                      "unexpected attack test clubs or calibration")
                partition(q["training"],q["calibration"],eligible_games(q["test"],clubs))
            ref=f["alerts"]["tasks"][task]["arms"]["context"]["results"]["balanced"]
            self.detect("football","alert"+task.title(),"football",label+" 첫 알림","A리그 · 공과 선수 이력 실험",
                "attack-matches","football?tab=alerts&task="+task,"경기",alarms,"test",["test"],"",ref,20)

    def clasico(self):
        if not self.has("clasico-passes"):
            return
        def index(name,rows):
            ensure_unique(rows,["game","half"],name)
            group={(q["game"],q["half"]):q for q in rows}
            check(len(rows)==4 and len({k[0]for k in group})==2 and
                  all(k[1] in ("1","2")for k in group),"incomplete Clásico periods")
            return group
        halves=index("periods",self.read("clasico-halves"))
        def passes(mode):
            return index(mode,self.select("clasico-passes",lambda r:r["mode"]==mode and r["method"]=="five"))
        raw=passes("raw")
        parts=self.doc["football"]["clasico"]
        for key,mode,label in (("elcRaw","raw","원래 시각"),("elcPrior","previous","이전 사건으로 보정"),
                               ("elcReview","review","리뷰 · 미래 포함")):
            chosen=passes(mode)
            check(chosen.keys()==raw.keys()==halves.keys(),"changed match or period")
            values=[(k[0],*pass_clock_counts(q,raw[k],halves[k]))for k,q in chosen.items()]
            refs=[q["methods"]["five"][mode]["counts"] for q in parts]
            target=tuple(sum(q[name]for q in refs)for name in ("hit","calls","target"))
            self.add("football",key,"football","엘클라시코 패스 양 끝","5Hz · "+label,"clasico-passes",
                "football?tab=clasico&view=game&method=five&mode="+mode,"경기",values,target,units=2)
        returns=index("return passes",self.select("clasico-series",lambda r:r["mode"]=="previous" and
                      r["method"]=="five" and r["sequence"]=="return"))
        previous=passes("previous")
        check(returns.keys()==previous.keys(),"different return population")
        values=[]
        for key,q in returns.items():
            hit,together,ordered,matched,first,last,n=convert(q,
                 ("live","together","ordered","matched","first","last","ref"))
            emitted=count(previous[key]["displayed"])
            check(hit<=together<=ordered<=matched<=min(first,last) and max(first,last)<=n and
                  hit<=emitted,"impossible one-two counts")
            values.append((key[0],hit,emitted,n))
        refs=[q["methods"]["five"]["previous"]["cards"]for q in parts]
        target=(sum(q["bins"]["return"]["live"]for q in refs),sum(q["realTime"]for q in refs),
                sum(q["bins"]["return"]["ref"]for q in refs))
        self.add("football","elcReturn","football","엘클라시코 원투 표시","5Hz · 이전 사건으로 보정",
            "clasico-series","football?tab=clasico&view=chains&method=five&mode=previous","경기",values,target,units=2)

    def pressure(self):
        if not self.has("pressure-scope"):
            return
        scope=self.read("pressure-scope")
        games=self.read("pressure-games")
        effects=self.read("pressure-effects")
        sectors=self.read("pressure-zones")
        timings=self.read("pressure-timing")
        clock=self.read("pressure-clock")
        for table,fields in ((scope,["game"]),(games,["game","kind"]),(clock,["game"]),
                             (effects,["competition","sample","kind","metric"]),
                             (sectors,["competition","length","edge","kind","metric"]),
                             (timings,["competition","press","support","metric"])):
            ensure_unique(table,fields,"pressure")
        sources={r["game"]:r for r in scope}
        check(len(scope)==len(clock)==425 and len(games)==3*len(scope),"missing pressure matches")
        doc=self.doc["football"]["afterPass"]
        for q in scope:
            filtered=sum(convert(q,("pattern","team","press","support","result","boundary","eligible")))
            check(filtered==count(q["assessed"]) and q["eligible"]==q["position_eligible"],
                  "incorrect eligibility exclusions")
        check(sum(count(q["assessed"])for q in scope)==self.doc["snapshots"]["all"]["total"],
              "missing 360 pass")
        check(sum(count(q["eligible"])for q in scope)==doc["groups"]["all"]["input"]["eligible"],
              "missing eligible pass")
        for q in clock:
            match=sources[q["game"]]
            check(all(q[k]==match[k] for k in ("eligible","reversedTimes","competition")),
                  "different clocks or events")
        for key,total in doc["checks"]["counts"].items():
            check(sum(count(q[key])for q in clock)==total,"old time audit "+key)
        outcomes=("take","active","for","against","same","quality","failed")
        check(tuple(doc["labels"])==outcomes,"outcome order")
        teams=defaultdict(list)
        regions=defaultdict(list)
        for g in games:
            check(sources[g["game"]]["competition"]==g["competition"],"different competition")
            n=sum(convert(g,("adjustTotal","metTotal")))
            eligible=count(sources[g["game"]]["eligible"])
            check(n<=eligible and (n==eligible or g["kind"]=="close"),"wrong pressure denominator")
            for name in ("all",g["competition"]):
                teams[name,g["kind"]].append(g)
        for q in sectors:
            regions[q["competition"],q["kind"],q["metric"]].append(q)
        check(len(teams)==3*len(doc["groups"]) and len(regions)==len(teams)*len(outcomes),
              "missing pressure arms")
        timing=defaultdict(list)
        for row in timings:
            key=row["metric"]
            check(row["press"] in ("0","1")and row["support"]in ("0","1"),"unknown plan")
            if key not in ("quality","failed"):
                length=5 if key in ("take","active")else 10
                buckets=[count(row["second"+str(i)]) for i in range(1,length+1)]
                check(sum(buckets)==count(row["outcomes"]),"inconsistent cumulative timeline")
            timing[row["competition"],key].append(row)
        primary=[q for q in effects if q["sample"]=="all"]
        check(len(primary)==len(regions),"missing effect")
        for q in primary:
            group,kind,key=q["competition"],q["kind"],q["metric"]
            source=teams[group,kind]
            bins=regions[group,kind,key]
            check(len(bins)==18 and len(timing[group,key])==4,"missing zones or pulses")
            target=doc["groups"][group]["results"]["all"][kind]
            idx=outcomes.index(key)
            for rows,by_game in ((source,True),(bins,False)):
                weights=[float(r["weight"]) for r in rows]
                weight=sum(weights)
                check(abs(weight-float(q["weight"]))<.000002,"different matching weights")
                for side,prefix in enumerate(("adjust","met")):
                    length=sum(count(r[prefix+"Total"])for r in rows)
                    kept=sum(count(r[prefix+"Kept"])for r in rows)
                    check((length,kept)==convert(q,[prefix+"Total",prefix+"Kept"])and kept<=length,
                          "wrong matched population")
                    field=prefix+"_"+key if by_game else prefix+"Outcome"
                    positive=sum(float(r[field])for r in rows)
                    check(abs(positive-float(q[prefix+"Outcome"]))<.000002 and
                          abs(positive-target["raw"][side][idx+1])<.000002 and length==target["raw"][side][0],
                          "pressure outcomes differ")
                    if kind!="close":
                        subset=[r for r in timing[group,key]if r[kind]==str(side)]
                        check(sum(count(r["total"])for r in subset)==length and
                              abs(sum(float(r["outcomes"])for r in subset)-positive)<.000002,
                              "pressure and support margins differ")
                    part="paired"+prefix.title()
                    field=prefix+"Paired_"+key if by_game else part
                    check(all(bool(r[field])==(w>0)for r,w in zip(rows,weights)),"spurious matched rate")
                    adjusted=target["adj"][side][idx]
                    if weight:
                        value=sum(float(r[field])*w for r,w in zip(rows,weights)if w)/weight
                        check(abs(value-float(q[part]))<.000001 and abs(adjusted-value)<.000001,
                              "incorrect matched pressure rate")
                    else:
                        check(not q[part] and adjusted is None,"empty rate must be blank")

    def photo_checks(self):
        if not self.has("photo-per-game"):
            return
        root = self.doc["subjects"]
        detail = self.read("photo-per-game")
        ensure_unique(detail, ("part","model","kind","game"), "photo-per-game")
        all_rows = self.read("photo-detection")
        ensure_unique(all_rows, ("part","model","kind","source"), "photo-detection")
        for kind,label in (("wall","수비벽 위치"),("corner","코너킥"),("direct","직접 프리킥")):
            source = "all" if kind=="wall" else "actions"
            for model,config in (("screen","화면"),("pitch","지면 추가")):
                def chosen(r):
                    return r["kind"]==kind and r["part"]=="test" and r["model"]==model
                ref, = [row for row in root["rows"] if chosen(row) and row["source"]==source]
                line, = [row for row in all_rows if chosen(row) and row["source"]==source]
                rows = list(filter(chosen, detail))
                for field in ("tp","pred","ref","n","photos","noticed","reachable","first","low","high"):
                    check(ref[field] == count(line[field]) == sum(count(row[field]) for row in rows),
                          "photo fields disagree "+field)
                check(ref["n"] == (3141 if kind=="wall" else 1656), "photo scoring population")
                self.detect("other","photo"+kind.title()+model.title(),"football",label,
                    "시험 사진 · "+config+(" · 전체" if kind=="wall" else " · 원 장면"),
                    "photo-per-game","stadium?view=subjects&topic="+kind+"&part=test&phase="+source,
                    "경기",rows,"game",["game"],"",ref,54)
        game_rows = self.read("photo-transfer-games")
        video = self.select("photo-transfer",lambda r:r["window"]=="2000")
        fields = ("model","kind","stage","group")
        ensure_unique(video, fields, "photo-transfer")
        ensure_unique(game_rows, fields+("game",), "photo-transfer-games")
        check((len(video),len(game_rows)) == (48,432), "incomplete photo transfer")
        key = lambda r: tuple(r[f] for f in fields)
        indexed = {key(q):q for q in root["video"] if q["window"]==2000}
        check(len(indexed) == len(video), "incomplete photo references")
        for total in video:
            expected = indexed[key(total)]
            cases = [q for q in game_rows if key(q)==key(total)]
            check({count(q["game"]) for q in cases} == set(range(1,10)), "photo broadcast coverage")
            for field in expected.keys()-set(fields)-{"window"}:
                check(count(total[field]) == expected[field] == sum(count(row[field]) for row in cases),
                      "photo broadcast counts differ "+field)

    def pitch(self):
        if not self.has("pitch-video"):
            return
        rows=self.read("pitch-video")
        seconds=self.read("pitch-timeline")
        shapes=self.read("pitch-formations")
        refs=self.doc["markVideo"]["groups"]
        parts=refs["test"]["parts"]
        conditions={"app","any","gate","fallback"}
        keys=("clip","view","method")
        ensure_unique(rows,keys,"pitch-video")
        ensure_unique(shapes,keys,"pitch-formations")
        ensure_unique(seconds,("clip","second"),"pitch-timeline")
        source=self.read("ground-clips")
        raw={(r["key"],r["mode"]):r for r in source}
        per_sec={(r["key"],r["mode"],r["second"]):r for r in self.read("ground-seconds")}
        ids={k for k,mode in raw if mode=="standard"}
        expected={(k,v,arm) for k in ids for v in parts for arm in conditions}
        index={tuple(r[f]for f in keys):r for r in rows}
        board={tuple(r[f]for f in keys):r for r in shapes}
        check(len(ids)==164 and set(index)==set(board)==expected,"paired camera inputs")
        check(len(seconds)==164*30 and "full"in parts,"one-second strips")
        distribution=defaultdict(Counter)
        spans=("mapped","pitch","xy","within2","side2","both5Ref","both5","withBallRef","withBall")
        for r in seconds:
            slug=r["clip"]
            check(count(r["second"])<30,"second in clip")
            ref=per_sec[slug,"standard",r["second"]]
            check((ref["game"],ref["split"])==(r["game"],r["split"]),"original footage")
            for arm in conditions:
                current={k:count(r[arm+"_"+k])for k in spans}
                check(current["withBall"]<=min(current["both5"],current["withBallRef"]) and
                      max(current["withBallRef"],current["both5"])<=current["both5Ref"]<=6 and
                      current["side2"]<=current["within2"]<=current["xy"]<=current["pitch"],
                      "simultaneous players and ball")
                for col in (spans if arm=="app" else ("pitch","both5Ref","withBallRef")):
                    check(current[col]==count(ref[col]),"mismatched clock "+arm+" "+col)
                distribution[slug,arm].update(current)
        metric=("pitch","found","xy","within1","within2","within5","side2","ball","ballHit","both5","both5Ref",
                "withBall","withBallRef","samples")
        frozen=("actors","estimates","linked","pitch","found","ball","ballHit","ballGiven","both5Ref","withBallRef")
        gains=("ref","both","new","lost","neither")
        by_group=defaultdict(list)
        for ix,r in index.items():
            key,view,arm=ix
            mode="detail"if view=="common10"else "standard"
            stage=raw[key,mode]
            shape=board[ix]
            ref=index[key,view,"app"]
            check((r["game"],r["split"])==(shape["game"],shape["split"])==(stage["game"],stage["split"]),
                  "trial metadata")
            check(count(r["samples"])==(180 if view=="full"else 90) and
                  all(r[k]==ref[k]for k in frozen),"changed session or athlete pool")
            if view=="full":
                check(all(distribution[key,arm][k]==count(r[k]) for k in spans),"clock sum")
                check(all(ref[k]==stage["counts_"+k]for k in metric),"app reproduction")
            for field,target in (("withBall","withBallRef"),("both5","both5Ref"),("within2","pitch"),("side2","pitch")):
                n,both,more,less,gone=convert(r,["compare_"+field+"_"+col for col in gains])
                check(n==count(r[target])==both+more+less+gone and count(ref[field])==both+less
                      and count(r[field])==both+more,"camera-on-camera comparison "+field)
            for group in ("all",r["split"],"game-"+r["game"]):
                by_group[group,view,arm].append(r)
        board_fields=(("ref_ranked","ranked"),("ref_samples","samples"),("ref_clear","clear"))
        for (group,view,arm),selection in by_group.items():
            target=refs[group]["parts"][view]
            original=target["reference"]["counts"]
            result=target["methods"][arm]
            counts=result["counts"]
            check(len(selection)==refs[group]["clips"],"recording coverage")
            for k in metric:
                check(sum(count(r[k])for r in selection)==counts[k],"video aggregate "+k)
            def shape_total(col):
                return sum(count(board[r["clip"],view,arm][col]) for r in selection)
            for name,internal in board_fields:
                check(shape_total(name)==original[internal],"formation denominator")
            for label in ("both","same","best","sameBest","clearExact","missing","plan","planSeveral"):
                check(shape_total("agreement_"+label)==result["team"]["agreement"][label],"formation agreement")
            for k in gains:
                check(sum(count(q["compare_withBall_"+k])for q in selection)==result["pairs"]["withBall"][k],
                      "camera transition count")
            if group!="test" or arm not in ("app","fallback"):
                continue
            tag=dict(full="표준 전체",common6="표준 공통",common10="정밀 공통")[view]
            title="앱 투영"if arm=="app"else "지면 보정 추가"
            url="projection?view=effect&pace="+view+"&new=fallback"
            self.add("other","sync"+view.title()+arm.title(),"football","양 팀 5명씩과 공",tag+" · "+title,
                "pitch-video",url,"경기",((r["game"],*convert(r,["withBall","withBallRef","samples"]))for r in selection),
                (counts["withBall"],counts["withBallRef"],counts["samples"]),"readiness",3)

    def jersey(self):
        """Count attempts and distinct confirmed tracks separately, within each clip."""
        if not self.has("ground-shirts"):
            return
        source = self.doc["ground"]
        fields = ("key","split","game","mode")
        rows = self.read("ground-shirts")
        ensure_unique(rows,fields,"ground-shirts")
        labels = self.read("ground-labels")
        ensure_unique(labels,("key",),"ground-labels")
        clips = {r["key"]: r for r in labels}
        delivered = {q["key"]: q for q in source["clips"]}
        modes = source["numbers"]
        check(set(clips)==set(delivered) and
              {(r["key"],r["mode"]) for r in rows}=={(k,m) for k in clips for m in modes}
              and len(rows)==len(clips)*len(modes),"jersey coverage")
        totals = defaultdict(Counter)
        paired = defaultdict(dict)
        for r in rows:
            k,m=r["key"],r["mode"]
            raw=clips[k]
            track=delivered[k]["modes"][m]["shirts"]
            check(all(raw[q]==r[q] for q in fields[:-1]) and
                  (raw["athleteTracks"],raw["jerseyTracks"],raw["eligible_"+m+"_samples"])==
                  (r["tracks"],r["numbers"],r["samples"]),"jersey denominator")
            values={q:count(value) for q,value in r.items() if q not in fields}
            check_jersey(values)
            paired[k][m]=values
            check(values==flatten_counts(track),"jersey CSV vs clip")
            for group in ("all",r["split"],"g"+r["game"]):
                totals[group,m].update(values)
        for key,pair in paired.items():
            if not self.doc.get("preview") or any("clock_stable" in v for v in pair.values()):
                check_link_times(pair,float(clips[key]["anchor"]))
        for (group,m),values in totals.items():
            target=source["groups"][group]
            check(values["numbers"]==target["native"]["jerseyTracks"] and
                  dict(values)==flatten_counts(target["modes"][m]["shirts"]),"jersey group totals")

    def restarts(self):
        if not self.has("restart-clips"):
            return
        labels=self.read("ground-labels")
        ensure_unique(labels,("key",),"ground-labels")
        rows=self.read("restart-clips")
        fields=("group","method","label","window","gate")
        ensure_unique(rows,fields,"restart-clips")
        summaries=self.doc["restartVideo"]
        ensure_unique(summaries,fields,"restartVideo")
        by_key={tuple(r[k]for k in fields):r for r in summaries}
        methods={r["method"]for r in rows}
        expected=video_controls(labels,methods)
        check(len(rows)==len(by_key)==2*len(expected) and
              (self.doc.get("preview") or methods=={"standard","fallback","detail"}),
              "restart coverage")
        data={}
        for r in rows:
            key=tuple(count(r[k]) if k=="window" else r[k] for k in fields)
            row={k:count(v) for k,v in r.items()if k not in fields}
            check(key[:-1] in expected and key[-1] in ("scene","unbroken"),"unknown restart category")
            check(all(row[k]==v for k,v in expected[key[:-1]].items()),"restart control or clock")
            check(row["joint"]<=min(row["kind"],row["hit"])<=max(row["kind"],row["hit"])<=row["time"] and
                  row["time"]<=min(row["n"],row["near"]) and row["near"]<=row["signals"] and
                  row["returned"]<=row["signals"] and row["groundHit"]<=min(row["ground"],row["ball"]) and
                  max(row["ground"],row["ball"])<=row["hasScreen"]<=row["clock"]<=row["examined"],
                  "restart signal accounting")
            check(by_key.get(key)==dict(zip(fields,key))|row,"restart CSV vs summary")
            data[key]=row
        for (group,mode,label,w,gate),row in data.items():
            if group=="all":
                parts=[data[g,mode,label,w,gate] for g in ("train","valid","test")
                       if (g,mode,label,w,gate)in data]
                check(all(sum(item[k]for item in parts)==v for k,v in row.items()),"restart group totals")
            if label=="total":
                parts=[data[group,mode,k,w,gate]for k in ("corner","start","penalty","restart")
                       if (group,mode,k,w,gate)in data]
                check(all(sum(item[k]for item in parts)==v for k,v in row.items()),"restart type totals")
            if gate=="scene":
                unrestricted=data[group,mode,label,w,"unbroken"]
                check(all(v<=unrestricted[k] for k,v in row.items()),"restart gate increased counts")
            if w!=5000:
                larger=data[group,mode,label,5000 if w==2000 else 2000,gate]
                check(all(v<=larger[k] for k,v in row.items()),"restart longer window lost observations")

    def broadcast(self):
        self.photo_checks()
        self.pitch()
        self.jersey()
        self.restarts()
        for sport in ("soccer","basketball"):
            rows=self.select("athletes",lambda r:r["dataset"]=="sportsmot-val-"+sport)
            for metric,title in (("player","선수 위치"),("id","선수 추적 ID")):
                self.detect("other",sport+metric,"football" if sport=="soccer"else sport,
                        title,"SportsMOT · 검증 영상","athletes","camera","클립",rows,
                        "sequence",["sequence"],metric+"_",self.doc["mot"][sport][metric],15)
        if self.has("ground-clips"):
            root=self.doc["ground"]["groups"]["test"]
            for mode,tag in (("standard","기본"),("detail","정밀")):
                if mode not in root["modes"]:
                    continue
                reference=root["modes"][mode]
                rows=self.select("ground-clips",lambda r:r["mode"]==mode and r["split"]=="test")
                check(len(rows)==root["clips"]==49,"test clips missing")
                for name,label in (("player","선수 위치"),("ball","공 위치"),("id","선수 추적 ID")):
                    self.detect("other",mode+name,"football",label,"SoccerNet GSR · "+tag,
                        "ground-clips","stadium?view=ground&mode="+mode,"경기",rows,"game",["key"],name+"_",reference[name],3)
                nums=reference["counts"]
                self.add("other",mode+"ground","football","선수 지면 위치 2m 이내","SoccerNet GSR · "+tag,
                    "ground-clips","stadium?view=ground&mode="+mode,"경기",((r["game"],*convert(r,["counts_within2","counts_xy","counts_pitch"]))for r in rows),
                    (nums["within2"],nums["xy"],nums["pitch"]),"decision",3)
        if self.has("football-wide"):
            rows=self.read("football-wide")
            self.detect("other","distBall","football","원거리 공","SoccerTrack · 두 카메라 전체",
                      "football-wide","camera?view=aerial","클립",rows,"key",["key"],"ball_",None,126)

    def spacing_probes(self,chart,paths):
        if not self.has("spacing-stages"):
            return
        positions=self.read("spacing-distances")
        probes=self.read("spacing-stages")
        totals=self.read("spacing-responses")
        slots=("mode","metric","arm","link","gate","scope")
        ensure_unique(positions,("key","mode","step","side"),"spacing-distances")
        ensure_unique(probes,("key","mode","metric","team"),"spacing-stages")
        ensure_unique(totals,slots,"spacing-responses")
        d=self.doc["spacing"]["explain"]
        check((len(positions),len(probes),len(totals))==(120*len(chart),4*len(chart),len(self.doc["spacing"]["groups"])),
              "incomplete paired spacing records")
        check(len(paths)==len(chart)*16 and len(d["rows"])==len(totals) and len(d["probes"])==len(probes),
              "missing probe rows")
        measured={}
        for r in positions:
            k=r["key"],r["mode"]
            i,side=convert(r,("step","side"))
            c=chart[k]
            check(i<60 and side<2 and side==int(r["side"]) and r["colour"]=="HA"[side] and
                  count(r["frame"])==25*i//2 and (r["game"],r["part"])==(c["game"],c["part"]),"frame clock")
            for name in ("ref","app","fallback"):
                expected=(c["reference"] if name=="ref" else c["views"][name])[i][side]
                for j,kind in enumerate(("depth","width"),1):
                    outcome,n,value=numeric_spacing(r,name,kind)
                    check((n,value)==(expected[0],expected[j]),"spacing value on screen")
                    measured[k,i,side,name,kind]=outcome
        markers={}
        check(len(probes)==len(d["probes"]),"different diagnostic record count")
        for v,on_screen in zip(probes,d["probes"]):
            k=(v["key"],v["mode"])
            check(v=={q:str(z)for q,z in on_screen.items()},"diagnostic export differs")
            check(v["team"]in ("0","1") and v["metric"]in ("depth","width") and
                  (v["game"],v["part"])==(chart[k]["game"],chart[k]["part"]),"probe origin")
            test=(k,v["metric"],int(v["team"]))
            check(test not in markers and all(re.fullmatch("[YNU]{60}",v[q])for q in ("V","B","S","X","SX")),
                  "diagnostic labels")
            markers[test]=v
        keyed={(r["key"],r["mode"],r["metric"],r["arm"],r["link"],r["team"]):r for r in paths}
        check(len(keyed)==len(paths),"duplicate paired records")
        cluster=defaultdict(Counter)
        games={r["game"]for r in paths if r["part"]=="test"}
        for (key,mode,metric,arm,link,team),r in keyed.items():
            k=key,mode
            info=chart[k]["orientation"]
            identified=info[link]
            aligned=int(team)if identified=="H"else 1-int(team)
            start=0 if link=="audit" else 60 if identified is None else info["at"]+1
            for j in range(60):
                check(r["reference"][j]==measured[k,j,int(team),"ref",metric],"incorrect reference threshold")
                expected="U"if j<start else measured[k,j,aligned,arm,metric]
                check(r["now"][j]==expected,"incorrect operational threshold")
            if link=="audit" and arm=="app":
                check(r["now"]==markers[k,metric,int(team)]["V"],"audit app baseline")
            fixed=keyed[key,mode,metric,"app",link,team]
            current=int(team)
            other=1-current if identified!=info["audit"] else current
            diagnostics={m:markers[k,metric,current if "S" in m else other][m]for m in ("B","S","X","SX")}
            subsets=["all",r["part"],"g"+r["game"]]
            if r["part"]=="test":
                subsets+=["except"+name for name in games if name!=r["game"]]
            for gate in ("now","hold"):
                summary=compare_spans(fixed,r,gate,diagnostics)
                for group in subsets:
                    cluster[mode,metric,arm,link,gate,group].update(summary)
        names={ref+ending for ref in ("false","open","true")for ending in ("Base","Shared","Extra","Continued","Held","Normal")}
        names|={m+s for m in ("B","S","X","SX")for s in ("Alert","Held","Normal")}
        names|={m+s for m in ("found","started")for s in ("Both","OnlyBase","OnlyNext","Neither")}
        check(set(cluster)=={tuple(r[k]for k in slots)for r in totals},"paired settings")
        check(len(totals)==len(d["rows"]),"different paired result count")
        for r,on_screen in zip(totals,d["rows"]):
            key=tuple(r[k]for k in slots)
            check(r=={t:str(v)for t,v in on_screen.items()}and set(r)==set(slots)|names,"paired export differs")
            check(all(count(r[v])==cluster[key][v]for v in names),"different paired starts or episodes")

    def spacing(self):
        if not self.has("spacing-windows"):
            return
        paths = self.read("spacing-windows")
        counts = self.read("spacing-clips")
        clusters = self.read("spacing-matches")
        target = self.doc["spacing"]
        keys = ("mode","metric","arm","link")
        ensure_unique(paths,(*keys,"key","team"),"spacing-windows")
        ensure_unique(counts,(*keys,"gate","key"),"spacing-clips")
        ensure_unique(clusters,(*keys,"gate","scope"),"spacing-matches")
        chart = {(q["key"],q["mode"]):q for q in target["charts"]}
        check(len(chart)==len(target["charts"]) and len(paths)==len(counts)==len(chart)*16,
              "different number of half-second traces")
        self.spacing_probes(chart,paths)
        tests = {k for k,v in chart.items() if v["part"]=="test"}
        check(len(tests)==98 and len({chart[k]["game"]for k in tests})==3,"broadcast test set")
        result = defaultdict(list)
        for r in paths:
            k = r["key"],r["mode"]
            source = chart[k]
            check((r["game"],r["part"])==(source["game"],source["part"]),"timeline attribution")
            pair = r["team"]
            check(pair in ("0","1"),"team coding")
            stored = source["paths"]["/".join(r[f] for f in keys[1:])][int(pair)]
            ref,now,held = (r[x] for x in ("reference","now","hold"))
            check(stored==[ref,now,held],"timeline differs from screen")
            scenes = source["scenes"]
            cuts = r["cuts"]
            check(cuts=="".join(str(int(i==0 or scenes[i-1]!=s)) for i,s in enumerate(scenes)),
                  "wrong scene boundaries")
            check(held=="".join("U" if cuts[i]=="1" or now[i-1]!=x else x for i,x in enumerate(now)),
                  "confirmation crossed a change or missing tick")
            info = source["orientation"]
            if r["link"]=="early":
                prefix = info["at"]+1 if info["early"] is not None else 60
                check(now[:prefix]=="U"*prefix,"prediction before team confirmation")
            for gate in ("now","hold"):
                case_key = tuple(r[f]for f in keys)+(gate,r["key"])
                result[case_key].append(recompute_alerts(ref,r[gate],cuts))
        def equal(entries,row):
            for name in entries[0][0]:
                check(count(row[name])==sum(q[0][name]for q in entries),"spacing check "+name)
            delays = [t/2 for q in entries for t in q[1]]
            check((row["medianDelay"]=="" and not delays)or
                bool(delays) and float(row["medianDelay"])==statistics.median(delays),"median latency")
        collection = defaultdict(list)
        for row in counts:
            key = tuple(row[f]for f in (*keys,"gate","key"))
            check(len(result[key])==2,"missing team")
            equal(result[key],row)
            collection[key[:-1]].append(row)
        lookup = {tuple(r[f] for f in (*keys,"gate","scope")):r for r in target["groups"]}
        check(len(lookup)==len(clusters),"spacing totals")
        for r in clusters:
            scope = r["scope"]
            k = tuple(r[f]for f in (*keys,"gate"))
            expected = lookup[k+(scope,)]
            series = [v for v in collection[k] if scope in ("all",v["part"],"g"+v["game"]) or
                      (scope.startswith("except") and v["part"]=="test" and "except"+v["game"]!=scope)]
            check(len(series)==count(r["clips"])==expected["clips"]>0,"spacing members")
            merged = [item for v in series for item in result[k+(v["key"],)]]
            equal(merged,r)
            for field in merged[0][0]:
                check(expected[field]==count(r[field]),"screen and table disagree "+field)
            check((expected["medianDelay"] is None and not r["medianDelay"])or
                  bool(r["medianDelay"]) and float(r["medianDelay"])==expected["medianDelay"],"screen latency")
            mode,metric,arm,link,gate=k
            if scope!="test" or link!="early" or mode!="standard":
                continue
            title = "앞뒤 길이 이탈" if metric=="depth" else "좌우 폭 이탈"
            condition = "기본 좌표" if arm=="app" else "추가 보정"
            label = condition+(" · 한 번" if gate=="now" else " · 두 번")
            self.add("other","warn"+metric.title()+arm.title()+gate.title(),"football",title+" 시점",
                label,"spacing-clips",f"stadium?view=warnings&mode=standard&metric={metric}&arm={arm}&gate={gate}",
                "경기",((q["game"],count(q["correct"]),count(q["alerts"])-count(q["unscored"]),count(q["active"]))for q in series),
                (expected["correct"],expected["alerts"]-expected["unscored"],expected["active"]),"detection",3)

    def tracknet(self):
        if not self.has("tracknet-pixels"):
            return
        records = self.read("tracknet-inputs")
        ensure_unique(records,["game","clip"],"tracknet-inputs")
        identity = lambda r: (r["game"],r["clip"])
        lookup = {identity(x):x for x in records}
        check(len(lookup)==95 and sum(count(r["frames"])for r in records)==19835,"TrackNet population")
        scores = self.doc["broadcastTennis"]["groups"]["all"]
        estimates = {}
        for key,display,hz in (("auto","자동 30Hz",30),("detail","정밀 30Hz",30),
                ("default","자동 15Hz",15),("sparse","자동 5Hz",5),("bare","기준점 없이 30Hz",30)):
            scope = scores["modes"][key]
            condition = "TrackNet · "+display
            route = "tennis?view=broadcast&setup="+key+"&topic="
            clips = {}
            for file,metric,name,page in (("tracknet-pixels","ball","공 중심 8px 이내","position"),
                                           ("tracknet-hits","hit","타격 시각","hit")):
                items = self.select(file,lambda r:r["mode"]==key)
                check(len(items)==95 and {identity(r) for r in items}==lookup.keys(),"unlinked "+file)
                for r in items:
                    k = identity(r)
                    check(count(r["hz"])==hz,"changed playback rate")
                    if metric=="hit":
                        check(r["ref"]==lookup[k]["hit"] and count(r["exact"])<=count(r["tp"]),"wrong timing sample")
                    else:
                        check(r["frames"]==lookup[k]["frames"] and r["fullVisible"]==lookup[k]["visible"] and
                           (hz!=30 or r["ref"]==r["fullVisible"]) and count(r["ref"])<=count(r["fullVisible"]),
                           "pixel frame selection")
                        check(count(r["tp"])==count(r["px8"])==count(r["proposal"])+count(r["gained"])-count(r["lost"]),
                              "pixel changes do not add up")
                    clips.setdefault(k,{})[metric] = rates(r,"")
                self.detect("other","tn"+metric.title()+key.title(),"tennis",name,condition,file,
                            route+page,"경기",items,"game",["game","clip"],"",scope[metric],10)
            estimates[key]=clips
            rows = self.select("tracknet-links-play",lambda r:r["mode"]==key)
            check(len(rows)==95 and {identity(r) for r in rows}==lookup.keys(),"missing trajectory")
            for r in rows:
                attr = convert(r,["dirAgree","dirShown","dirRef","ref"])
                check(0<=attr[0]<=attr[1]<=attr[2]<=attr[3],"impossible shot direction")
                check(all(sum(count(r[c+v])for c in ("line","cross","middle"))==count(r["dir"+v])
                      for v in ("Agree","Shown","Ref")),"course directions")
            info=scope["routes"]
            self.add("other","tnRoute"+key.title(),"tennis","연속 타구 방향",condition,
                 "tracknet-links-play",route+"route","경기",
                 ((r["game"],*convert(r,["dirAgree","dirShown","dirRef"]))for r in rows),
                 (info["dirAgree"],info["dirShown"],info["dirRef"]),"decision",10)
        if self.has("racket-sensitivity"):
            results = self.read("racket-sensitivity")
            ensure_unique([dict(r,exclusion=r["skip"] or "full")for r in results],
                          ["mode","task","source","exclusion"],"racket sensitivity")
            check(len(results)==28,"exclusions incomplete")
            base = {"R"+r["clip"].zfill(3):rates(r,"") for r in self.read("tennis")}
            for row in results:
                if row["task"]=="side":
                    continue
                if row["source"]=="rack":
                    source = base
                else:
                    label = "hit" if row["task"]=="hit" else "ball"
                    source = {"T"+str(a).zfill(2)+"-"+str(b).zfill(2):entry[label] for (a,b),entry in estimates[row["mode"]].items()}
                chosen = set(row["skip"].split())
                check(chosen <= set(source) and len(chosen)+count(row["clips"])==len(source),"omitted tennis sample")
                after = [x for k,x in source.items() if k not in chosen]
                check(tuple(map(sum,zip(*after)))==rates(row,""),"exclusion recheck")

    def codec(self):
        if not self.has("codec-condition"):
            return
        flat = self.read("codec-condition")
        paired = self.read("codec-pairs")
        swaps = self.read("codec-offsets")
        changes = self.read("codec-change")
        ensure_unique(flat,("clip","quality"),"codec-condition")
        ensure_unique(paired,("clip","quality"),"codec-pairs")
        ensure_unique(swaps,("source","quality"),"codec-offsets")
        ensure_unique(changes,("quality",),"codec-change")
        doc = self.doc["codec"]
        original = {q["clip"]:q for q in self.read("tennis")}
        test = {k for k,q in original.items() if q["split"]=="test"}
        twins = {"241","378"}
        qualities = {"0":"File","91":"Q91","95":"Q95"}
        ids = test|twins
        index = {(q["clip"],q["quality"]):q for q in flat}
        check(len(test)==22 and len(ids)==24 and set(index)=={(k,a)for k in ids for a in qualities},
              "codec test split")
        check({(k,a) for k in ids for a in ("91","95")}=={(q["clip"],q["quality"])for q in paired}
              and {(k,a) for k in twins for a in qualities}=={(q["source"],q["quality"])for q in swaps}
              and {q["quality"] for q in changes}=={"91","95"},"paired test groups")
        for (clip,quality),r in index.items():
            hit,called,target = rates(r,"")
            base = original[clip]
            check(r["scope"]==("test"if clip in test else "twins") and base["frames"]==r["frames"]
                  and base["labels"]==r["labels"] and count(base["ref"])==target,"codec provenance")
            hyp,off,far,missed,other = convert(r,("offered","off","far","missed","spurious"))
            check(hit+far+missed==target and hit+far+other==called and target+off==count(r["labels"])
                  and other<=off and hit<=hyp<=target and count(r["tight"])<=hit<=count(r["wide"])<=min(called,target)
                  and called<=count(r["display"])<=count(r["frames"]),"codec selection")
            net,motion,both=convert(r,("net","motion","both"))
            check(both<=min(net,motion) and net+motion-both<=hyp,"candidate intersection")
            if quality=="0":
                replay=doc["history"][clip]
                check(convert(r,("different","frames","status"))==tuple(int(replay[k])for k in ("different","frames","status")),
                      "replay totals")
                if not count(r["different"]):
                    check(rates(base,"")==rates(r,""),"source replay")
        for r in paired+swaps:
            quality=r["quality"]
            common,A,B,missed=convert(r,("joint","first","second","neither"))
            n=count(r["reference"])
            together,apart,left,right,absent=convert(r,("together","apart","left","right","absent"))
            if "source" in r:
                a,b=index["241",quality],index["378",quality]
                source=index[r["source"],quality]
                check(common+(A if r["source"]=="241" else B)==count(source["tp"]),"swapped labels")
            else:
                clip=r["clip"]
                a,b=index[clip,"0"],index[clip,quality]
                source=a
                check(a["scope"]==b["scope"]==r["scope"] and
                      (common+A,common+B)==(count(a["tp"]),count(b["tp"])),"codec gains and losses")
            check(count(r["firstNet"])<=count(r["firstOffer"])<=B and count(r["secondNet"])<=count(r["secondOffer"])<=A
                  and common+A+B+missed==n==count(source["ref"]),"codec overlap")
            check((a["pred"],b["pred"])==(r["leftSignal"],r["rightSignal"]) and a["frames"]==b["frames"]==r["frames"]
                  and together+apart+left+right+absent==count(a["frames"]) and
                  together+apart+left==count(a["display"]) and together+apart+right==count(b["display"]),"codec continuity")
        def combined_f1(arm,omit=None):
            counts = [rates(index[k,arm],"")for k in test if k!=omit]
            hit,called,target = map(sum,zip(*counts))
            return 2*hit/(called+target)
        for quality,name in qualities.items():
            subset=[index[k,quality]for k in sorted(test)]
            reference = next(x for x in doc["modes"] if str(x["quality"])==quality)
            for col in ("frames","display","gap1","gap2","longer","offered","net","motion","spurious","missed","far","payload"):
                check(sum(count(r[col])for r in subset)==reference[col],"codec summary "+col)
            title="원본"if quality=="0"else "JPEG "+quality
            self.detect("other","codec"+name,"tennis","재입력 · 공 중심 12px 이내","시험 22개 · "+title,
                         "codec-condition","tennis?view=codec&quality="+quality,"클립",subset,
                         "clip",["clip"],"",reference,len(test))
            if quality=="0":
                continue
            row=next(q for q in changes if q["quality"]==quality)
            delta=combined_f1(quality)-combined_f1("0")
            reduced={k:combined_f1(quality,k)-combined_f1("0",k)for k in test}
            check(round(delta,8)==float(row["change"]) and count(row["n"])==22 and count(row["rounds"])==10000,
                  "codec paired F1")
            for cap,fn in (("Min",min),("Max",max)):
                expected=round(fn(reduced.values()),8)
                omitted=row[cap.lower()+"Without"]
                check(omitted in reduced and expected==round(reduced[omitted],8)==float(row["omit"+cap]),
                      "codec omitted clip")
            for col,value in next(x for x in doc["pairs"]if str(x["quality"])==quality).items():
                if col not in ("quality","clips"):
                    check(value==sum(count(r[col]) for r in paired if r["scope"]=="test" and r["quality"]==quality),
                          "paired summary "+col)

    def court(self):
        self.codec()
        self.tracknet()
        for hz in ("25","10"):
            rows=self.select("nba",lambda r:r["hz"]==hz)
            ref=self.doc["nba"][hz]
            self.detect("other","nba"+hz,"basketball","소유자 교체","NBA 좌표 · "+hz+"Hz",
               "nba","basketball?view=passes","경기",rows,"game",["game","window"],"transfer_",ref["transfer"],ref["games"])
        if self.has("acb"):
            rows=self.select("acb",lambda r:r["condition"]=="full25")
            for kind,label in (("pass","패스"),("screen","스크린"),("switch","수비 교대")):
                self.detect("other","acb"+kind,"basketball",label,"ACB 좌표 · 25Hz",
                 "acb","basketball?view=screens","경기",rows,"game",["game"],kind+"_base_",
                 self.doc["acb"]["cells"]["full25"]["totals"]["base"][kind],10)
        if self.has("tennis"):
            for subset,key,label in (("test","tennisTest","시험"),("all","tennis","전체")):
                refs=self.doc["tennis"]
                if subset=="test":
                    refs=refs["split"]["test"]
                rows=self.select("tennis",lambda r:subset=="all" or r["split"]==subset)
                self.detect("other",key,"tennis","공 중심 12px 이내","RacketVision · "+label,
                         "tennis","tennis","클립",rows,"clip",["clip"],"",refs,refs["clips"])
        if self.has("rally-rates"):
            for hz in ("5","30","60"):
                rows=self.select("rally-rates",lambda r:r["cap"]==hz)
                ref=self.doc["rallyRates"]["items"][hz]
                self.detect("other","rally"+hz,"tennis","타격 후보 시각","RacketVision · AI 표식 · 최대 "+hz+"Hz",
                     "rally-rates","tennis?view=rates","클립",rows,"clip",["clip"],"",
                     dict(tp=ref["timed"],pred=ref["frames"]["calls"],ref=ref["ref"]),15)

    def baseball(self):
        season=self.read("kbo")
        ensure_unique(season,["game"],"kbo")
        for r in season:
            if r["imported"]=="1":
                correct=(r["away"],r["home"])==(r["reference_away"],r["reference_home"])
                check(int(correct)==count(r["score_ok"]),"KBO score mismatch")
            else:
                check(r["imported"]=="0" and not r["score_ok"] and r["hold"],"missing exclusion")
        ref=self.doc["baseball"]["archive"]
        self.add("other","kbo","baseball","최종 점수","KBO · 기록 입력","kbo","baseball","시즌",
             ((r["season"],count(r["score_ok"]or "0"),count(r["imported"]),1)for r in season),
             (ref["score"],ref["matched"],ref["listed"]),"decision",4)
        if self.has("mlb-games"):
            rows=self.read("mlb-games")
            ensure_unique(rows,["gid"],"mlb-games")
            group,=[g for g in self.doc["retro"]["seasons"] if g["label"]=="all"]
            for mode,title in (("turn","타석"),("play","사건")):
                n,hit=mode+"Pass",mode+"Score"
                for row in rows:
                    check(bool(row[hit])==(row[n]=="1"),"missing completed game result")
                self.add("other","mlb"+mode,"baseball","최종 점수","Retrosheet · "+title+"별 입력",
                   "mlb-games","baseball?view=book","시즌",((r["year"],count(r[hit] or "0"),count(r[n]or "0"),1)
                   for r in rows),(group[hit],group[n],group["games"]),"decision",10)
        if self.has("battery"):
            rows=self.select("battery",lambda r:r["split"]=="test")
            ensure_unique(rows,["name"],"battery")
            ref=self.doc["battery"]["groups"]["test"]["total"]
            self.add("other","trio","baseball","투수·포수·타자 모두 일치","BaseballCV · 시험 사진","battery",
                "baseball?view=battery","사진",((r["name"],count(r["learned_allNamed"]),count(r["learned_sampled"]),1)
                for r in rows),(ref["learned"]["allNamed"],ref["learned"]["sampled"],ref["n"]),"decision",409)
        if self.has("throw-calendar"):
            rows=self.select("throw-calendar",lambda r:r["arm"]=="axis" and r["history"]=="0")
            ensure_unique(rows,["game"],"throw-calendar")
            ref,=[g for g in self.doc["mound"]["flight"]["summary"]if
                  g["stage"]==g["code"]==g["hand"]=="all"and not g["history"]and g["arm"]=="axis"]
            self.add("other","plate","baseball","홈 플레이트 위치 10cm 이내","초기 조건과 회전축 제공",
                "throw-calendar","baseball?view=mound","경기",((r["game"],count(r["close10"]),
                    count(r["sample"]),count(r["sample"]))for r in rows),
                (ref["close10"],ref["sample"],ref["sample"]),"decision",81)

    def results(self):
        self.tactics()
        self.pass_variants()
        self.coverage()
        self.clasico()
        self.pressure()
        self.broadcast()
        self.spacing()
        self.court()
        self.baseball()
        check(not set(self.out["football"]).intersection(self.out["other"]),"duplicate identifier")
        return self.out


def collect(directory,document):
    return Tables(directory,document).results()


def rows_for(ledger,part):
    for key,row in ledger[part].items():
        for value in row["values"]:
            yield dict(key=key,sport=row["sport"],source=row["source"],kind=row["kind"],level=row["level"],
                       **value,ratio=ratio(value["hit"],value["target"]),
                       conditional=ratio(value["hit"],value["reported"]))



def check_export(directory,doc):
    root=directory/"csv"
    files=doc["files"]
    check(set(files)=={p.name for p in root.glob("*.csv")},"unexpected table list")
    rows=0
    for file,expected in files.items():
        path=root/file
        check(Path(file).name==file and file.endswith(".csv")and not path.is_symlink(),
              "invalid export path")
        total=sum(1 for _ in read_csv(path))
        check(type(expected)is int and total==expected and total>0,"different row count "+file)
        rows+=total
    return rows


def verify(directory):
    doc=json.loads((directory/"summary.json").read_bytes())
    if doc.get("preview") is not False or doc.get("missing")!=[]:
        raise ValueError("use a completed release")
    return verify_results(directory,doc)


def verify_results(directory,doc):
    folder=directory/"csv"
    n=check_export(directory,doc)
    recomputed=collect(folder,doc)
    check(recomputed==doc["evidence"],"different distribution in summary")
    for part in TOPICS:
        exported=list(read_csv(folder/("evidence-"+part+".csv")))
        values=list(rows_for(recomputed,part))
        check(len(exported)==len(values),"different number of comparisons")
        for row,ref in zip(exported,values):
            comparable={k:"" if value is None else str(value)for k,value in ref.items()}
            check(row==comparable,"different result for "+ref["key"])
    return recomputed,len(doc["files"]),n


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--report",type=Path,default=BASE)
    cli.add_argument("--sport",choices=list(NAMES))
    cli.add_argument("--key",help="print individual cases of this measure")
    cli.add_argument("--json",action="store_true")
    args=cli.parse_args()
    d,files,n=verify(args.report)
    records={k:v for obj in d.values()for k,v in obj.items()
             if args.sport is None or v["sport"]==args.sport}
    if args.key:
        check(args.key in records,"unknown metric")
        records={args.key:records[args.key]}
    if args.json:
        print(json.dumps(dict(notice=NOTICE,files=files,rows=n,results=records),ensure_ascii=False,allow_nan=False))
        return
    if any(v["sport"]=="baseball" for v in records.values()):
        print(NOTICE)
    print(f"{files:,}개 표에서 {n:,}행 확인")
    print("항목 · 일치 / 출력 또는 판정 / 기준 · 전체에서 일치 · 단위별 중앙값")
    if any(v["kind"]=="readiness" for v in records.values()):
        print("양 팀 5명씩과 공은 동시 포착 / 비교 가능 / 전체 시점 순서입니다.")
    for k,v in records.items():
        print(k,v["title"],v["setting"],
              f'{v["hit"]:,} / {v["reported"]:,} / {v["target"]:,} · {v["ratio"]:.2%} · {v["median"]:.2%}')
        if v["kind"]=="readiness":
            print("  비교 가능한 시점 중 동시 포착",format(v["conditional"],".2%"))
        if args.key:
            for item in v["values"]:
                print(item["unit"],item["hit"],item["reported"],item["target"])


if __name__=="__main__":
    try:
        main()
    except (ValueError,KeyError,OSError,csv.Error)as exc:
        sys.exit("검증 실패 · "+str(exc))

