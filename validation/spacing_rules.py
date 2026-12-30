"""Pure temporal rules for spacing warnings. No fitting, interpolation or frame redistribution."""
from __future__ import annotations

from collections import Counter
from itertools import groupby
from statistics import median

YES,NO,UNKNOWN = "Y","N","U"
INDEX = {"depth":1,"width":2}
MINIMUM = {"depth":5,"width":4}
LIMIT = {"depth":30,"width":36}


def decision(people,metric):
    rate = people[INDEX[metric]]
    if rate is None or people[0]<MINIMUM[metric]:
        return UNKNOWN
    if metric=="depth":
        return YES if rate>LIMIT[metric] else NO
    return YES if rate<LIMIT[metric] else NO


def stable(path,scenes):
    if len(path)!=len(scenes):
        raise ValueError("scene length")
    return "".join(value if i and path[i-1]==value and scenes[i-1]==scenes[i]
                   else UNKNOWN for i,value in enumerate(path))


def ends(path):
    """Closed intervals, including the last sample of the clip."""
    at = 0
    for symbol,seconds in groupby(path):
        length = sum(1 for _ in seconds)
        if symbol==YES and length>=3:
            yield at,at+length-1
        at += length


def detail(ref,observed,scenes):
    if (not ref or len(ref)!=len(observed) or len(observed)!=len(scenes)
            or not set(ref+observed)<=set("YNU")):
        raise ValueError("invalid status path")
    events = Counter(zip(ref,observed))
    openings = Counter()
    for t,x in enumerate(observed):
        if x==YES and (not t or observed[t-1]!=YES or scenes[t-1]!=scenes[t]):
            openings[ref[t]]+=1
    row = dict(samples=len(ref),active=ref.count(YES),normal=ref.count(NO),unknown=ref.count(UNKNOWN),
               alerts=observed.count(YES),withheld=observed.count(UNKNOWN),
               correct=events[YES,YES],wrong=events[NO,YES],unscored=events[UNKNOWN,YES],
               quiet=events[NO,NO],missed=events[YES,NO],lost=events[YES,UNKNOWN],
               falseStart=openings[NO],trueStart=openings[YES],openStart=openings[UNKNOWN])
    hits = []
    starts = []
    latencies = []
    before = 0
    for start,end in ends(ref):
        first = observed.find(YES,start,end+1)
        carried = bool(first==start and first>0 and observed[first-1]==YES and scenes[first-1]==scenes[first])
        fresh = next((i for i in range(start,end+1) if observed[i]==YES and
                      (i==0 or observed[i-1]!=YES or scenes[i]!=scenes[i-1])), -1)
        if fresh>=0:
            starts.append(fresh-start)
        hits.append((start,end,first,int(carried),fresh))
        if first>=0:
            latencies.append(first-start)
            before+=int(carried)
    row.update(episodes=len(hits),found=len(latencies),prompt=sum(t<=2 for t in latencies),
               carried=before,delaySteps=sum(latencies),initiated=len(starts),
               initiatedSoon=sum(t<=2 for t in starts),initSteps=sum(starts))
    return row,hits


def codes(document,metric,arm,assignment,side):
    o = document["orientation"]
    if assignment not in ("early","audit") or side not in (0,1):
        raise ValueError("unknown side")
    label = o[assignment]
    if label is None:
        return UNKNOWN*len(document["reference"])
    app_index = side if label=="H" else 1-side
    first = o["at"]+1 if assignment=="early" else 0
    return "".join(decision(v[app_index],metric) if j>=first else UNKNOWN
                    for j,v in enumerate(document["views"][arm]))


def compare(document,metric,arm,assignment,side):
    ref = "".join(decision(v[side],metric)for v in document["reference"])
    scenes = document["scenes"]
    start = codes(document,metric,arm,assignment,side)
    confirmed = stable(start,scenes)
    all_cases = []
    for path in (start,confirmed):
        row,hits = detail(ref,path,scenes)
        all_cases.append((row,hits,path))
    direct,paired = all_cases
    for a,b in zip(direct[1],paired[1],strict=True):
        if a[:2]!=b[:2] or b[2]>=0 and not 0<=a[2]<=b[2]:
            raise ValueError("persistence must not introduce new detections")
    if paired[0]["falseStart"]>direct[0]["falseStart"]+direct[0]["trueStart"]+direct[0]["openStart"]:
        raise ValueError("unexpected additional burst")
    return ref,all_cases


def totals(items):
    count = Counter()
    waits = []
    for record,episodes,_ in items:
        count.update(record)
        waits.extend((first-start)/2 for start,end,first,carried,fresh in episodes if first>=0)
    if not count or count["found"]!=len(waits) or count["delaySteps"]!=2*sum(waits):
        raise ValueError("event accounting")
    return dict(count,medianDelay=median(waits)if waits else None)


def verify(q):
    if not (q["samples"]==q["normal"]+q["unknown"]+q["active"]
            and q["active"]==q["correct"]+q["missed"]+q["lost"]
            and q["alerts"]==q["correct"]+q["wrong"]+q["unscored"]
            and q["quiet"]+q["wrong"]<=q["normal"]
            and 0<=q["trueStart"]<=q["correct"] and 0<=q["falseStart"]<=q["wrong"]
            and 0<=q["openStart"]<=q["unscored"]<=q["unknown"]
            and 0<=q["carried"]<=q["prompt"]<=q["found"]<=min(q["episodes"],q["correct"])
            and 0<=q["initiatedSoon"]<=min(q["initiated"],q["prompt"]) and
                q["found"]-q["carried"]<=q["initiated"]<=min(q["found"],q["trueStart"])
            and q["episodes"]*3<=q["active"] and 0<=q["lost"]<=q["withheld"]<=q["samples"]
            and (q["medianDelay"] is None)==(q["found"]==0)):
        raise ValueError("spacing inequalities")
    return q

