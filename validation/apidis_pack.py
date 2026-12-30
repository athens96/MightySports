"""Camera-by-camera counts. Keep repeated timestamps, matched inputs, and raw samples distinct."""
from __future__ import annotations

from collections import Counter
from itertools import combinations

from common import HERE, CACHE, OUT, load, rates, ratio, summarize
from apidis_score import TAG, MODES, HORIZONS
from apidis_reference import TAG as TRUTH
from apidis_clock import TAG as CLOCK
from apidis_raw import CAMERAS


def total_ball(rows):
    m=summarize(rows)
    out={key:sum(r[key] for r in rows) for key in
         ("n","hiddenCalls","hidden","visibleCalls","r6","r24")}
    status=Counter()
    methods={}
    for r in rows:
        status.update(r["status"])
        for k,(hit,n) in r["methods"].items():
            source=methods.setdefault(k,[0,0])
            source[0]+=hit
            source[1]+=n
    assert sum(v[0] for v in methods.values())==m["tp"]
    assert out["hiddenCalls"]+out["visibleCalls"]==m["pred"] and out["n"]==m["ref"]+out["hidden"]
    return dict(**m,**out,within=ratio(m["tp"],out["visibleCalls"]),status=dict(status),methods=methods)


def total_rows(rows):
    return dict(**{k:total_ball([r[k]for r in rows])for k in ("ball","first")},
                **{k:summarize([r[k]for r in rows])for k in ("player","identity")},
                **{k:sum(r[k]for r in rows)for k in ("samples","unknown","switched","tracks")})


def duration(rows):
    result={}
    for s in HORIZONS:
        samples=[v[str(s)]for v in rows]
        group=dict(eligible=sum(v["eligible"]for v in samples),maxError=max(v["maxError"]for v in samples))
        for name in ("ten","common"):
            values=[q[name] for q in samples]
            section={k:sum(z.get(k,0)for z in values)for k in ("both","kept","continuous","only")}
            assert 0<=section["only"]<=section["continuous"]<=section["kept"]<=section["both"]<=group["eligible"]
            group[name]=section
        left,right=group["ten"],group["common"]
        group["shared"]=left["continuous"]-left["only"]
        assert group["shared"]==right["continuous"]-right["only"]
        result[str(s)]=group
    return result


def paired(main,other,both,only_main,only_other):
    assert both+only_main==main["tp"] and both+only_other==other["tp"]
    assert main["n"]==other["n"] and main["ref"]==other["ref"]
    neither=main["ref"]-both-only_main-only_other
    assert neither>=0
    return dict(both=both,nativeOnly=only_main,tenOnly=only_other,neither=neither)


def state(row):
    if row["hit"]:
        assert row["call"] and row["marked"]
        return "T"
    if row["marked"]:
        return "F" if row["call"] else "M"
    return "D" if row["call"] else "U"


def stamp(cam):
    return {r["stamp"]:r for r in load(CACHE/CLOCK/f"{cam}.json")["rows"]}


def unison(clocks,scheme):
    common=sorted(set.intersection(*(set(clocks[j])for j in CAMERAS)))
    data=[]
    observed=set()
    for t in common:
        stamps=tuple(clocks[i][t]["ms"] for i in CAMERAS)
        delta=[t0-t for t0 in stamps]
        trusted=[clocks[i][t]["known"]for i in CAMERAS]
        location="pick" if max(t,*stamps)<30000 else "compare" if min(t,*stamps)>=30000 else "boundary"
        row=dict(t=t,delta=delta,split=location,precise=max(map(abs,delta))<=40,
                 distinct=stamps not in observed,checked=all(trusted),accepted=sum(int(a)<<k for k,a in enumerate(trusted)))
        observed.add(stamps)
        for key,source in scheme.items():
            encoded=[]
            for cam,ms in zip(CAMERAS,stamps,strict=True):
                q=source[cam][ms if key=="native" else t]
                assert q["ms"]==ms
                encoded.append(state(q))
            row[key]="".join(encoded)
        data.append(row)
    assert len(data)==1498 and sum(r["precise"] for r in data)==655
    assert sum(r["distinct"]for r in data)==1497 and sum(r["checked"]for r in data)==42
    assert Counter(r["split"]for r in data)==dict(pick=749,compare=748,boundary=1)
    return data


def coverage(rows,key,cams=CAMERAS):
    assert set(cams)<=set(CAMERAS) and cams
    monitored=visible=hit=any_call=has_wrong=wrong_only=0
    overlaps=Counter()
    for q in rows:
        word=q[key]
        use="".join(word[k-1]for k in cams)
        action="T" in use
        potential=any(k in use for k in "FTM")
        all_seven=any(k in word for k in "FTM")
        wrong=any(k in use for k in "FD")
        any_call+=int(action or wrong)
        has_wrong+=int(wrong)
        wrong_only+=int(wrong and not action)
        hit+=int(action)
        visible+=int(potential)
        monitored+=int(all_seven)
        if all_seven:
            overlaps[use.count("T")]+=1
    assert hit<=visible<=monitored<=len(rows) and hit+wrong_only==any_call
    return dict(n=len(rows),possible=monitored,visible=visible,hit=hit,display=any_call,
                extra=has_wrong,onlyWrong=wrong_only,together=[overlaps[i] for i in range(len(cams)+1)])


def optimize(rows):
    """No access to the second part of a play while choosing cameras."""
    picked=[]
    for size in range(1,len(CAMERAS)+1):
        winner=None
        for option in combinations(CAMERAS,size):
            q=coverage(rows,"native",option)
            if winner is None or q["hit"]>winner[1]["hit"]:
                winner=option,q
        picked.append(winner)
    return picked


def selections(rows):
    first=[q for q in rows if q["split"]=="pick"]
    last=[q for q in rows if q["split"]=="compare"]
    left={q["t"]+q["delta"][k] for q in first for k in range(7)}
    right={q["t"]+q["delta"][k] for q in last for k in range(7)}
    assert max(left)<30000<=min(right)
    return [dict(cameras=list(cams),selection=body,compare=coverage(last,"native",cams))
            for cams,body in optimize(first)]


def opportunities(streams,shots):
    events=[]
    for s in shots:
        values=[]
        for cam in CAMERAS:
            selected=[q for q in streams[cam]if abs(q["t"]-s["ms"])<=600]
            hits=[r for r in selected if r["hit"]]
            window=min((q["t"]-s["ms"]for q in hits),key=abs,default=None)
            values.append(dict(camera=cam,samples=len(selected),marked=sum(r["marked"]for r in selected),
                               calls=sum(r["call"]for r in selected),hits=len(hits),near=window))
        events.append(dict(**s,cameras=values))
    return events


def assemble(inputs,clocks,shots):
    base=inputs["raw"]
    converted=inputs["sync"]
    cameras={}
    raw={}
    proxy={}
    for i in CAMERAS:
        a,b=base[i],converted[i]
        assert a["camera"]==b["camera"]==i and a["info"]==b["info"] and a["clock"]==b["clock"]
        assert a["part"]=="raw" and b["part"]=="sync"
        scores={**a["scores"],**b["scores"]}
        assert tuple(scores)==MODES
        row=dict(info=a["info"],clock=a["clock"],scores=scores,windows=a["windows"])
        pair=a["pair"]
        row["pair"]=paired(scores["common"]["ball"],scores["ten"]["ball"],pair["both"],
                           pair["nativeOnly"],pair["tenOnly"])
        cameras[i]=row
        raw[i]={q["t"]:q for q in a["streams"]["native"]}
        proxy[i]={q["t"]:q for q in b["streams"]["sync"]}
        assert set(proxy[i])==set(clocks[i])
        strict={q["t"]:q for q in b["streams"]["strict"]}
        assert {t:q for t,q in proxy[i].items()if clocks[i][t]["known"]}==strict
        assert all(raw[i][q["ms"]]["marked"]==q["marked"] for q in proxy[i].values())

    def merged(sequence):
        scores={key:total_rows([cameras[i]["scores"][key] for i in sequence])for key in MODES}
        join={k:sum(cameras[i]["pair"][k] for i in sequence) for k in ("nativeOnly","tenOnly","both")}
        pair=paired(scores["common"]["ball"],scores["ten"]["ball"],join["both"],join["nativeOnly"],join["tenOnly"])
        return dict(scores=scores,windows=duration([cameras[i]["windows"]for i in sequence]),pair=pair)
    groups=dict(all=merged(CAMERAS),flat=merged([i for i in CAMERAS if not cameras[i]["info"]["fish"]]),
                fish=merged([i for i in CAMERAS if cameras[i]["info"]["fish"]]))
    all_scores=groups["all"]["scores"]
    ref=all_scores["native"]
    assert (ref["ball"]["n"],ref["ball"]["ref"],ref["player"]["ref"],ref["unknown"])==(26709,12900,64191,18)
    proxy_ref=all_scores["sync"]
    assert (proxy_ref["ball"]["n"],proxy_ref["player"]["ref"])==(10498,76920)
    assert all_scores["strict"]["ball"]["n"]==4899
    rows=unison(clocks,dict(native=raw,proxy=proxy))
    for row in rows:
        assert all((a in "TFM")== (b in "TFM") for a,b in zip(row["native"],row["proxy"],strict=True))
    masks={k:{s:coverage([v for v in rows if k=="all" or v[k]],s) for s in ("native","proxy")}
           for k in ("all","distinct","precise","checked")}
    shots_data=opportunities({i:list(z.values())for i,z in raw.items()},shots)
    assert len(shots_data)==5
    return dict(groups=groups,cameras=cameras,grid=rows,compare=masks,
                choice=selections(rows),shots=shots_data)


def collect():
    data={k:{i:load(OUT/TAG/f"{k}-{i}.json")for i in CAMERAS} for k in ("raw","sync")}
    return assemble(data,{i:stamp(i)for i in CAMERAS},load(CACHE/TRUTH/"shots.json"))


def camera_rows(summary):
    for cam,entry in summary["cameras"].items():
        for mode in MODES:
            item=entry["scores"][mode]
            row=dict(camera=cam,fisheye=entry["info"]["fish"],variant=mode)
            for k,v in item.items():
                if isinstance(v,dict):
                    row.update({k+"_"+field:n for field,n in v.items()if not isinstance(n,dict)})
                else:
                    row[k]=v
            if mode=="native":
                row.update({"clock_"+k:v for k,v in entry["clock"].items()if not isinstance(v,dict)})
                row.update({"info_"+k:v for k,v in entry["info"].items()})
                row.update({"pair_"+k:v for k,v in entry["pair"].items()})
            if mode in ("ten","common"):
                for key,window in entry["windows"].items():
                    row.update({f"window_{key}s_{k}":v for k,v in window[mode].items()})
                    row[f"window_{key}s_eligible"]=window["eligible"]
            yield row


def time_rows(summary):
    for q in summary["grid"]:
        out=dict(stamp_ms=q["t"],partition=q["split"],first_tuple=q["distinct"],within_40ms=q["precise"],
                 all_images=q["checked"])
        for i in range(7):
            name="view_"+str(i+1)+"_"
            out.update({name+"source_ms":q["delta"][i]+q["t"], name+"native":q["native"][i],
                       name+"proxy":q["proxy"][i], name+"image":bool(q["accepted"]&(1<<i))})
        yield out


def selection_rows(summary):
    for q in summary["choice"]:
        out=dict(n=len(q["cameras"]),cameras=" ".join(map(str,q["cameras"])))
        for mode in ("selection","compare"):
            out.update({mode+"_"+key:value for key,value in q[mode].items()if key!="together"})
        yield out


def shot_rows(summary):
    for q in summary["shots"]:
        for r in q["cameras"]:
            yield dict(time_ms=q["ms"],attempt=q["kind"],official_points=q["score"],**r)


if __name__=="__main__":
    result=collect()
    for key,value in result["groups"]["all"]["scores"].items():
        print(key,[(k,value[k]["tp"],value[k]["pred"],value[k]["ref"])for k in ("ball","player","identity")])
    print("csv",*(len(list(fn(result))) for fn in (camera_rows,time_rows,selection_rows,shot_rows)))

