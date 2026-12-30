"""Clock integrity and virtual ball diagnostics after binary identification.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter, defaultdict

import league_link as league
from common import HERE, OUT, file_hash, guard, load, save
import retro_source as book
from retro_source import require

RESULT=OUT/"league-clock"/"summary.json"
VIRTUAL=("physical","withV","holdFour")


def merge(points):
    out=[]
    for a,b in sorted(points):
        require(a < b)
        if not out or a>out[-1][1]:
            out.append([a,b])
        else:
            out[-1][1]=max(out[-1][1],b)
    return out


def intersections(values, masks):
    """Union duration and number of input intervals touching the other union."""
    union=merge(masks)
    hits=0
    overlap=[]
    for a,b in values:
        touched=False
        for left,right in union:
            if left>=b:
                break
            if right<=a:
                continue
            touched=True
            overlap.append((max(left,a),min(right,b)))
        hits+=int(touched)
    return hits,sum(b-a for a,b in merge(overlap))


def interval(r):
    a=league.stamp(r["a"])
    return round(a*1000),round((a+(r["b"]-r["a"]))*1000)


def split_check(number,kind,rows):
    train,test=([interval(r) for r in rows if r["subset"]==k] for k in league.SPLITS)
    hit,duration=intersections(test,train)
    require(len(train)+len(test)==len(rows))
    return dict(video=number,kind=kind,segments=len(rows),negStart=sum(r["a"]<0 for r in rows),
              training=len(train),testing=len(test),touch=hit,overlap=duration,
              testMs=sum(b-a for a,b in merge(test)),allMs=sum(b-a for a,b in merge(train+test)))


def activities(number, short, long, negative):
    groups=defaultdict(set)
    total=Counter()
    for r in long:
        a=league.stamp(r["a"])
        for item in r["annotations"]:
            left,right=item["segment"]
            require(-.0001<=left<right<=r["b"]-r["a"]+.0001)
            label=item["label"]
            pair=round((a+left)*1000),round((a+right)*1000)
            groups[label,*pair].add(r["subset"])
            total[label]+=1
    events=[]
    for kind in sorted(total):
        keys=[(a,b) for k,a,b in groups if k==kind]
        hits,_=intersections(keys,[interval(r) for r in short if kind in r["labels"]])
        events.append(dict(video=number,kind=kind,annotations=total[kind],unique=len(keys),
                          shared=sum(len(groups[kind,a,b])==2 for a,b in keys),
                          clipOverlap=hits,clips=sum(kind in r["labels"] for r in short)))
    neg=[interval(r) for r in negative]
    whole,overlap=intersections(neg,list(map(interval,short)))
    matched,duration=intersections(neg,[(a,b) for _,a,b in groups])
    return events,dict(video=number,negative=len(negative),shortOverlap=whole,shortMs=overlap,
                       activityOverlap=matched,activityMs=duration)


def held_indexes(rows):
    times=defaultdict(list)
    for i,r in enumerate(rows):
        times[interval(r)].append(i)
    hold=set()
    for ids in times.values():
        if len(ids)==4 and all(rows[i]["labels"]==["ball"] and not ({"type","speed"} & rows[i].keys()) for i in ids):
            hold.update(ids)
    return hold,sum(len(a)>1 for a in times.values())


def issued(plays):
    normal=[]
    augmented=[]
    virtual=set()
    total=Counter()
    for r in plays:
        seq="".join(c for c,*_ in r["_pitches"])
        normal.append(seq)
        suffix=r["pitches"].rsplit(".",1)[-1]
        count=suffix.count("V")
        augmented.append(seq)
        if count:
            require(suffix.endswith("V"*count),"virtual ball mixed with throws")
            total.update(rows=1,placed=count,iw=int(r["iw"]=="1"),mixed=int(bool(seq)))
            start=sum(map(len,augmented))
            virtual.update(range(start,start+count))
            augmented.append("B"*count)
    return league.binary("".join(normal)),league.binary("".join(augmented)),virtual,total


def clock_compare(candidate,entries,plays):
    test=league.ordered(entries,"day")
    withheld,ties=held_indexes(test)
    code="".join(map(league.pitch_code,test))
    normal,full,virtual,amounts=issued(plays)
    result=[]
    for method in VIRTUAL:
        q=code if method!="holdFour" else "".join(c for i,c in enumerate(code) if i not in withheld)
        ref=full if method=="withV" else normal
        cost,pairs,miss,more=league.mandatory(q,ref)
        joint=sum(i in withheld and j in virtual for i,j in pairs) if method=="withV" else 0
        mat=sum(q[i]==ref[j] for i,j in pairs)
        if method=="physical":
            require(cost==candidate["edits"] and mat==candidate["same"] and
                    len(normal)==candidate["official"] and len(test)==candidate["clips"])
        result.append(dict(video=candidate["video"],game=candidate["game"],method=method,
                    query=len(q),target=len(ref),cost=cost,paired=mat,forced=len(pairs),onlyQuery=miss,
                    onlyRecord=more,aligned=joint,unknown=sum("speed" not in v for v in test),ties=ties,
                    flagged=len(withheld),placed=len(virtual),walks=amounts["iw"],
                    affected=amounts["rows"],mixed=amounts["mixed"]))
    return result


def signature():
    return dict(connection=file_hash(league.REPORT), book=book.signature(),
                code=guard("league-clock",[HERE/"BIG_LEAGUE_COUNTS.md",HERE/"league_clock.py"]))


def run():
    short,long,negative=league.read_source()
    split=[]
    profiles=[]
    quiet=[]
    clocks=[]
    for i,k in enumerate(sorted(short),1):
        split.extend([split_check(i,"short",short[k]),split_check(i,"long",long[k])])
        tags,samples=activities(i,short[k],long[k],negative.get(k,[]))
        profiles.extend(tags)
        quiet.append(samples)
    matched={r["game"]:r for r in league.read()["links"] if r["method"]=="day"}
    for info,plays,_ in book.slate(2017, subset=matched):
        key=matched[info["gid"]]
        clips=short[sorted(short)[key["video"]-1]]
        clocks.extend(clock_compare(key, clips, plays))
    require(len(clocks)==len(matched)*len(VIRTUAL))
    save(RESULT,dict(source=signature(),output=dict(split=split,events=profiles,negatives=quiet,
                         virtual=sorted(clocks,key=lambda r:r["video"]))))


def read():
    data=load(RESULT)
    require(data["source"]==signature())
    return data["output"]


if __name__=="__main__":
    run()
    print({k:len(v)for k,v in read().items()})
