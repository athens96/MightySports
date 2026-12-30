"""Competition-held-out evaluation and time-indexed coverage around registered changes."""
from __future__ import annotations

from collections import Counter, defaultdict
import time
import numpy as np
from common import OUT, HERE, load, save, guard, rates, file_hash
import moment_source as source
import moment_alarm as trial
import moment_model as trained
import moment_hits as link
import moment_crosscheck as verify
from moment_stream import ARMS
from moment_source import SECTORS, require

TAG = "moment-score-v2"
SCOPES = ("all","attack","defence","opening","different","under5","partial","ten")
CHOICES = ("instant","recent","posted","initial")


def revision():
    return guard(TAG,[HERE / n for n in ("MOMENTS.md","MOMENT_COVERAGE.md","moment_source.py",
           "moment_model.py","moment_alarm.py","moment_stream.py","moment_hits.py","moment_crosscheck.py",
           "moment_score.py")])


def total(items):
    c = Counter()
    for q in items:
        c.update(q)
    return dict(c)


def scores(raw, run):
    fields = ["n","fresh","carry"]
    for k in CHOICES:
        fields.extend([k+"Calls",k+"Hit",k+"Line"])
    groups = {g:dict.fromkeys(fields,0) for g in SCOPES}
    by_form = defaultdict(lambda:dict.fromkeys(fields,0))
    for team in (0,1):
        initial = raw["initial"][team]
        for obs, signal, current in zip(raw["rows"],run["signals"][team],run["board"][team],strict=True):
            event, half, stamp, role, single, lead, fresh, margin, votes, n = signal
            require((event,half,stamp,role)==(obs["id"],obs["period"],obs["ms"],int(obs["team"]!=team)),
                    "same snapshot")
            gold = obs["truth"][role]
            num = obs["counts"][role]
            stats = (groups["all"],groups["defence" if role else "attack"],
                     groups["opening" if gold==initial else "different"],
                     groups["under5" if num<5 else "partial" if num<10 else "ten"],by_form[gold])
            values = (single,lead,current,initial)
            for c in stats:
                c["n"]+=1
                c["fresh"]+=fresh
                c["carry"]+=lead is not None and not fresh
                for k,v in zip(CHOICES,values,strict=True):
                    if v:
                        c[k+"Calls"]+=1
                        c[k+"Hit"]+=v==gold
                        c[k+"Line"]+=v[0]==gold[0]
    return groups,by_form


def clamped(signal, shift):
    return (signal[1]==shift["period"] and signal[0]>shift["id"]
            and 0<=signal[2]-shift["ms"]<=link.LIMIT)


def opportunity(raw, run):
    changes = [q for q in raw["shifts"] if q["before"]!=q["after"]]
    alerts = run["alerts"]
    joined = {k:{i:(j,d) for i,j,d in link.pair(changes,alerts,k)} for k in link.LEVELS}
    output = []
    for i,row in enumerate(changes):
        team, mark = row["team"], row["after"]
        observations = run["signals"][team]
        sampled = [j for j,v in enumerate(observations) if clamped(v,row)]
        batch = [observations[j] for j in sampled]
        fresh = [v for v in batch if v[6]]
        when = joined["time"].get(i)
        hit = joined["target"].get(i)
        # Grouped counts diagnose where detection fails. Some windows overlap.
        result = dict(views=len(batch), active=len(fresh), appeared=sum(e[4]==mark for e in fresh),
                      ranked=sum(e[5] is not None for e in batch), supported=sum(e[5]==mark for e in batch),
                      matches=sum(run["board"][team][j]==mark for j in sampled),
                      target=int(bool(hit)), time=int(bool(when)), both=int(i in joined["both"]),
                      delay=hit[1] if hit else None,
                      previous=run["board"][team][sampled[0]-1] if sampled and sampled[0]>0 else raw["initial"][team])
        # previous is for diagnostics only; do not treat a no-snapshot window as at kickoff.
        if not sampled:
            result["previous"]=None
        output.append(result)
    require(len(output)==run["score"]["ref"] and sum(q["target"] for q in output)==run["score"]["target"],
            "change accounting")
    return output


def metadata(raw):
    result=Counter()
    for q in raw["shifts"]:
        different=q["before"]!=q["after"]
        prefix="change" if different else "same"
        result.update({prefix:1, prefix+"Roles":int(bool(q["moved"])), prefix+"Swap":int(q["swap"]),
                       prefix+"Players":q["shared"],prefix+"Moves":q["moved"],
                       prefix+"Opening":int(q["raw"]==0),prefix+"Line":int(q["before"][0]!=q["after"][0])})
    return dict(result)


def audit_one(raw, policies):
    m = dict(key=raw["key"],sector=raw["sector"],league=raw["league"],counts=raw["counts"],
             recorded=metadata(raw), arms={})
    changes = [{k:r[k] for k in ("period","ms","team","before","after","shared","moved","swap","id")}
               for r in raw["shifts"] if r["before"]!=r["after"]]
    for arm in ARMS:
        run=trial.read(raw["key"],arm,policies[arm],len(raw["rows"]))
        require(run["score"]==link.summarize(raw,run["alerts"]),"linked release counts")
        moments,by_label=scores(raw,run)
        for q,r in zip(changes,opportunity(raw,run),strict=True):
            q[arm]=r
        m["arms"][arm]=dict(scopes=moments, names=dict(by_label), alarms=run["score"])
    return m,changes


def failure_rows(changes,arm):
    x=[q[arm] for q in changes]
    return dict(n=len(x), noView=sum(not r["views"] for r in x), few=sum(r["active"]<3 for r in x),
                three=sum(r["active"]>=3 for r in x),
                candidate=sum(r["appeared"]>0 for r in x), someLead=sum(r["supported"]>0 for r in x),
                recent=sum(bool(r["ranked"]) for r in x), board=sum(bool(r["matches"]) for r in x),
                already=sum(q[arm]["previous"]==q["after"] for q in changes),
                hit=sum(r["target"] for r in x))


def combined(games, changes):
    result=dict(matches=len(games), withData=sum(bool(g["counts"].get("views",0)) for g in games),
                counts=total(g["counts"] for g in games), recorded=total(g["recorded"] for g in games))
    for arm in ARMS:
        blocks = [g["arms"][arm] for g in games]
        by_label=sorted(set().union(*(d["names"].keys() for d in blocks)))
        alarms = total({k:v for k,v in part["alarms"].items() if k!="delay"} for part in blocks)
        waits = [v for part in blocks for v in part["alarms"]["delay"]]
        alarms["median"]=round(float(np.median(waits))/1000.,3) if waits else None
        alarms["p90"]=round(float(np.quantile(waits,.9))/1000.,3) if waits else None
        result[arm]=dict(scopes={scope:total(d["scopes"][scope] for d in blocks) for scope in SCOPES},
                         names={name:total(d["names"][name] for d in blocks if name in d["names"]) for name in by_label},
                         alarms=alarms, availability=failure_rows(changes,arm))
    return result


def validate(doc):
    group=doc["groups"]["all"]
    counts=group["counts"]
    require((group["matches"],group["withData"],counts["views"],counts["starts"],counts["shifts"],
             counts["changes"])==(425,418,322034,850,1434,448),"whole sample")
    r=group["recorded"]
    require(r["same"]+r["change"]==counts["shifts"] and r["change"]==counts["changes"]==len(doc["changes"]),
            "change split")
    for name,q in doc["groups"].items():
        for arm in ARMS:
            stages=q[arm]
            all_=stages["scopes"]["all"]
            require(all_["n"]==q["counts"].get("views",0)*2,"both teams")
            for buckets in [("attack","defence"),("opening","different"),("under5","partial","ten")]:
                require(total(stages["scopes"][k] for k in buckets)==all_,"no overlapping snapshots")
            require(total(stages["names"].values())==all_,"subsets by name")
            a=stages["alarms"]
            require(0<=a["both"]<=a["target"]<=a["time"]<=min(a["pred"],a["ref"]) and
                    a["ref"]==q["recorded"].get("change",0)==stages["availability"]["n"],"alert controls")
            if name in SECTORS:
                cross=doc["verified"][name][arm]
                require((cross["samples"],cross["alarms"],cross["links"])==
                        (all_["n"],a["pred"],4*q["matches"]), "independent check")
        for k in ("initialHit","initialCalls","initialLine"):
            require(q["app"]["scopes"]["all"][k]==q["lab"]["scopes"]["all"][k],"different opening labels")
    require(group["app"]["scopes"]["attack"]["instantHit"]==3231 and
            group["app"]["scopes"]["defence"]["instantHit"]==14044, "release rank reconciliation")
    return doc


def collect():
    data=load(OUT/TAG/"scores.json")
    require(data["code"]==revision() and data["checks"]==verify.version(),"moments rerun")
    return validate(data)


def run():
    start=time.monotonic()
    code,base,reader=revision(),source.version(),trial.version()
    rows=[]
    changes=[]
    policies={}
    checked={}
    check=verify.version()
    for name in SECTORS:
        proof=load(OUT/verify.TAG/(name+".json"))
        require(proof["code"]==check,"different verification")
        checked[name]=proof["groups"]
        params=trial.settings(name,reader)
        policies[name]={arm:{k:v for k,v in p.items() if k!="signature"} for arm,p in params.items()}
        for key in trained.split(name)["test"]:
            result,found=audit_one(source.read(key,base),params)
            rows.append(result)
            changes.extend(dict(key=key, sector=name,**r) for r in found)
        print(name,len(rows),round(time.monotonic()-start,2),flush=True)
    groups={"all":combined(rows,changes)}
    for k in SECTORS:
        groups[k]=combined([q for q in rows if q["sector"]==k],[q for q in changes if q["sector"]==k])
    summary=validate(dict(groups=groups, policies=policies,verified=checked,checks=check,code=code,changes=changes))
    save(OUT/TAG/"scores.json",summary)
    save(OUT/TAG/"matches.json",dict(code=code,games=rows))
    for a in ARMS:
        g=groups["all"][a]
        print(a,g["alarms"],g["availability"],g["scopes"]["all"])


if __name__=="__main__":
    run()

