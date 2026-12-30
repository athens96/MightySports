"""Report assets for the approach to a pass and the separate unprompted experiment."""
from __future__ import annotations

from common import HERE, load
import posture_data
import pose_alignment
import pose_pass
import pose_score
import pose_stream
import pose_review
from pose_pass import require

TAGS=((posture_data.TAG,2),*[(m.TAG,1) for m in (pose_alignment,pose_pass,pose_score,pose_stream,pose_review)])
TOPICS=("gates","option-states","ranks","angles","paired","clips","sources","times","distance",
        "segments","offsets","show","stream","stability")
JOINT=("both","added","lost","neither")


def collect():
    checks=pose_alignment.read()
    scores=pose_score.read()
    verify_cases(scores)
    paired,stories=pose_review.read()
    feed=pose_stream.read()
    for game in checks:
        key=game["key"]
        require(key in scores and key in stories and key in paired,"linked game")
        require(len(stories[key]["cases"])==sum(min(n,3)for n in stories[key]["eligible"].values()),
                "example coverage")
        for clip in stories[key]["cases"]:
            chosen=next(frame for frame in clip["frames"]if frame["at"]==clip["duration"]-2)
            def best(name):
                return clip["target"] in chosen[name][:3]
            require(pose_review.kind(best("near"),best("blend"))==clip["category"],"clip result")
    require(all(sum(r["modes"][k]["successful"] for r in feed)==13449 for k in feed[0]["modes"]),
            "stream denominator")
    return dict(checks=checks,scores=scores,paired=paired,stories=stories,feed=feed)


def verify_cases(scores):
    all_rows=scores["both"]
    parts=[scores[k] for k in posture_data.KEYS]
    for b,rows in all_rows.items():
        require(sum(t[b]["n"]for t in parts)==rows["n"],"case split")
        for key,vals in rows["scores"].items():
            for scope in pose_score.FILTERS:
                r=vals[scope]
                for method,v in r["methods"].items():
                    require(sum(v[2:6])==sum(v[6:10])==r["n"] and sum(v[6:8])<=v[1]<=v[0],"rank counts")
                    separate=[t[b]["scores"][key][scope]["methods"][method]for t in parts]
                    require([sum(col)for col in zip(*separate,strict=True)]==v,"case totals")


def rank_columns(v):
    return dict(zip([k+str(i)for i in (1,3)for k in JOINT],v,strict=True))


def tables(pack):
    out={k:[] for k in TOPICS}
    for game,groups in pack["scores"].items():
        for group,values in groups.items():
            for when,row in values["scores"].items():
                common=dict(game=game,group=group,when=when,n=values["n"],estimated=values["estimates"])
                if "states"in row:
                    out["option-states"].append(dict(common,**{k:row["states"].get(k,0)
                        for k in ("noRecentOwner","beforePossession","differentOwner","empty","available")}))
                for scope in pose_score.FILTERS:
                    r=row[scope]
                    head=dict(common,scope=scope,size=r["n"])
                    out["gates"].append(dict(head,candidate=r["candidate"],shoulder=r["shoulder"]))
                    for method,v in r["methods"].items():
                        out["ranks"].append(dict(head,method=method,issued=v[0],included=v[1],**rank_columns(v[2:])))
                for set_name,axes in row.get("angle",{}).items():
                    for k,v in axes.items():
                        out["angles"].append(dict(common,sample=set_name,axis=k,**dict(zip(
                            ("comparable","mean","median","within45","over90"),v,strict=True))))
    for game,sets in pack["paired"].items():
        for scope,values in sets.items():
            head={k:v for k,v in values.items()if k not in ("summary","refresh")}
            for method,v in values["summary"].items():
                out["paired"].append(dict(game=game,scope=scope,method=method,**head,included=v[0],
                                            **rank_columns(v[1:]),**dict(zip(
                                            ["refresh_"+k for k in JOINT],values["refresh"],strict=True))))
    for game,sets in pack["stories"].items():
        for c in sets["cases"]:
            head={k:v for k,v in c.items()if k not in ("target","frames")}
            for f in c["frames"]:
                def position(seq):
                    if seq is None:
                        return None
                    return (seq.index(c["target"])+1)if c["target"]in seq else 0
                out["clips"].append(dict(game=game,**head,tenths=f["at"],players=len(f["p"]),
                   ball=f["ball"]is not None,observedBody=f["body"]is not None,
                   nearRank=position(f["near"]),bodyRank=position(f["blend"]),
                   **{k+"Live":position(v)for k,v in f.get("live",{}).items()}))
    for a in pack["checks"]:
        key=a["key"]
        out["sources"].append(dict(game=key,frames5=a["frames"],empty=a["empty"],
                               **{k+"25":v for k,v in a["inventory"].items()},**a["audit"]))
        out["times"].extend(dict(game=key,**{k:v for k,v in c.items()if k!="changes"}) for c in a["clocks"])
        out["distance"].extend(dict(game=key,**v)for v in a["errors"])
        out["segments"].extend(a["rows"])
        out["offsets"].extend(dict(game=key,**v)for v in a["offsets"])
    for game in pack["feed"]:
        for mode,study in game["modes"].items():
            head=dict(game=game["key"],pose=game["pose"],mode=mode,
                    **{k:v for k,v in study.items()if k not in ("stability","policies")})
            for m,(one,three)in study["stability"].items():
                out["stability"].append(dict(head,method=m,change1=one,change3=three))
            for policy,details in study["policies"].items():
                inputs=dict(head,policy=policy,**{k:v for k,v in details.items()if k not in ("outcomes","methods")})
                out["show"].append(dict(inputs,**{k+"List":v for k,v in details["outcomes"].items()}))
                for m,stats in details["methods"].items():
                    out["stream"].append(dict(inputs,method=m,
                      **{k:v for k,v in stats.items()if k!="lead"},
                      **{"ahead"+str(100*i):v for i,v in enumerate(stats["lead"],2)}))
    return {"posture-"+k+".csv":rows for k,rows in out.items()}

