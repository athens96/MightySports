"""Counters for the fixed axis controls. No per-event direction selection."""
from collections import Counter,defaultdict
import axis_checks as check
from axis_checks import OUT,load,require,RADII,SPECIAL

TAG=check.TAG
COUNT=425
CONDITIONS=("raw","turn","won","nonposs","trained")
GROUPS=("external","cup22","cup23","all")


def total(items):
    c=Counter()
    for q in items:c.update(q)
    return dict(c)


def sections(items):
    groups=defaultdict(check.init)
    for doc in items:
        for part in doc["groups"]:
            groups[part["kind"],part["team"]].update({k:v for k,v in part.items()if k not in ("kind","team")})
    return groups


def decide(training):
    return sorted(sig for sig,v in training.items()if v["actor"]>=100 and
                  (v["turn2"]-v["raw2"])*10>=v["actor"])


def infer(kind,team,x,rules):
    c=dict(x)
    for n in RADII:
        for method,turn in (("won",kind==SPECIAL),("nonposs",team=="other"),("trained",(kind,team)in rules)):
            c[method+str(n)]=c[("turn"if turn else"raw")+str(n)]
        require(0<=c["both"+str(n)]<=min(c[f"raw{n}"],c[f"turn{n}"]) and
             all(0<=c[k+str(n)]<=c["actor"]for k in CONDITIONS),"axis actor totals")
    require(c["actor"]+c["absent"]+c["ambiguous"]==c["eligible"]<=min(c["location"],c["views"])and
            c["views"]<=c["events"],"view eligibility")
    return c


def summary(items,rules,detail=True):
    by={}
    variants=[]
    for (kind,team),row in sorted(sections(items).items()):
        one=infer(kind,team,row,rules)
        variants.append(dict(kind=kind,team=team,**one))
        by.setdefault(kind,Counter()).update(one)
    summary=total(by.values())
    keep=by if detail else {k:q for k,q in by.items()if k==SPECIAL}
    output=dict(matches=len(items),linked=sum(bool(x["linked"])for x in items),
            competitions=len({x["signature"]["group"]for x in items}),
            observed=sum(x["linked"]for x in items),missing=sum(x["unmatched"]for x in items),
            raw=sum(x["total"]for x in items),photos=sum(x["views"]for x in items),
            together=total(x["pairs"]for x in items),totals=summary,by=keep)
    if detail:output["variants"]=variants
    require(output["observed"]+output["missing"]==output["photos"] and output["raw"]>=summary["events"]
             and output["observed"]>=summary["views"],"join and period completeness")
    return output


def collect():
    rev=check.version()
    registry=load(OUT/"stats360-inputs.json")
    rows=[check.read(key,rev,registry,group)for key,group in check.inventory().items()if key!=check.BAD]
    competitions=defaultdict(list)
    for r in rows:competitions[r["signature"]["group"]].append(r)
    train=competitions[check.YEAR_A]
    hold=competitions[check.YEAR_B]
    outside=[r for r in rows if r["signature"]["group"]not in (check.YEAR_A,check.YEAR_B)]
    require((len(rows),len(train),len(hold),len(outside))==(COUNT,64,64,297),"axis subsets")
    rules=decide(sections(train))
    samples={k:summary(v,rules)for k,v in zip(GROUPS,(outside,train,hold,rows),strict=True)}
    for k,s in samples.items():
        require(total({a:b for a,b in v.items()if a not in ("kind","team")}for v in s["variants"])==s["totals"],
                ("axis summary",k))
    require(total(samples[k]["totals"]for k in GROUPS[:-1])==samples["all"]["totals"],"group totals")
    leagues={k:summary(v,rules,False)for k,v in sorted(competitions.items())}
    return dict(trained=rules,groups=samples,competitions=leagues,missing=check.BAD)


def csv_files(data):
    types=[]
    leagues=[]
    for sample,u in data["groups"].items():
        for row in u["variants"]:
            types.append(dict(sample=sample,turnByTraining=[row["kind"],row["team"]]in [list(q)for q in data["trained"]],**row))
    for key,s in {**data["groups"],**data["competitions"]}.items():
        context={k:v for k,v in s.items()if isinstance(v,int)}
        for label,z in (("all",s["totals"]),(SPECIAL,s["by"][SPECIAL])):
            pair={f"foul_{k}":v for k,v in s["together"].items()}
            leagues.append(dict(sample=key,eventsCompared=label,**context,**z,**pair))
    return {"axis-types.csv":types,"axis-groups.csv":leagues}


if __name__=="__main__":
    study=collect()
    print(study["trained"],{k:len(v)for k,v in csv_files(study).items()})
    for k,row in study["groups"].items():print(k,row["totals"]["actor"],row["by"][SPECIAL]["turn2"])
