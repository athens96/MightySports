"""Aggregate all matched records. Never import a participant's name or number into reports."""
import shirt_sides as sides
from graph_numbers import require,merge,continuous
from shirt_sides import match,DIRECTIONS,CONDITIONS

TAG=sides.TAG
GROUPS=("regular","sameGames","extra")


def summarize(entries):
    n=sum(q["n"]for q in entries)
    result=dict(n=len(entries),people=n)
    for team in CONDITIONS:
        choices=merge(x[team]["checks"]for x in entries)
        require(choices["closestNumber"]<=choices["ballAndActor"]<=choices["clearest"]<=len(entries)and
                choices["ownNear"]+choices["otherNear"]<=choices["keepers"]<=len(entries)and
                choices["bothLists"]<=choices["listed"]<=choices["numbers"]<=22*len(entries),
                "roster counts")
        options={}
        for tag in DIRECTIONS:
            batch=[x[team]["positions"][tag]for x in entries]
            p=continuous(x["person"]for x in batch)
            b=continuous(x["ball"]for x in batch)
            matched=sum(x["people"]for x in batch)
            require(matched<=n and p["n"]==choices["listedLocation"],"target counts")
            options[tag]=dict(ball=b,person=p,responded=matched)
        result[team]=dict(checks=choices,options=options)
    return result


def collect(parts):
    rev=sides.version()
    games=[sides.read(g,ref,rev)for g,ref in match.pairings()]
    probes={}
    for group in GROUPS:
        selected=[q for q in games if group=="regular"or q["extra"]]
        array=[r for g in selected for r in g["records"]if (r["period"]>2)==(group=="extra")]
        require(len(selected)==(64 if group=="regular"else 3),"scope")
        actions={k:summarize([x for x in array if x["kind"]==k])for k in match.KINDS}
        probes[group]=dict(games=len(selected),actions=actions)
    for kind in match.KINDS:
        main=probes["regular"]["actions"][kind]
        extra=probes["extra"]["actions"][kind]
        original=parts["all"]["regular"][kind]
        overall=parts["all"]["throughExtra"][kind]
        require(main["n"]==original["n"]and main["n"]+extra["n"]==overall["n"]and
             main["people"]==original["picture"]["reference"]and
             main["same"]["options"]["first"]["responded"]==original["direction"]["first"]["ref"],
             "fixed observations")
    return probes


def csv_files(probes):
    complete=[]
    joins=[]
    for group,sample in probes.items():
        for kind,q in sample["actions"].items():
            for team in CONDITIONS:
                tags=dict(scope=group,games=sample["games"],kind=kind,windows=q["n"],positions=q["people"],teams=team)
                joins.append(dict(**tags,**q[team]["checks"]))
                for orientation,v in q[team]["options"].items():
                    stats={k+"_"+t:a for k in ("ball","person")for t,a in v[k].items()}
                    complete.append(dict(**tags,method=orientation,matched=v["responded"],**stats))
    return {"graph-sides.csv":joins,"graph-orientations.csv":complete}
