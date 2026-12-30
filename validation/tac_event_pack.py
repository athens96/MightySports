"""Release event exposure summaries only; credit and source restrictions in TAC_EVENT.md."""
from __future__ import annotations

from collections import Counter
from common import load, OUT
import tac_event as ev
from tac_event import RULES, STATES, CLOCKS, EDGES, ACT, require

TAG = ev.TAG


def by_game(q):
    for game in q["rows"]:
        rows=[r for r in q["events"] if r["game"]==game["game"]]
        for rule in RULES:
            events=[r for r in rows if rule in r["rules"]]
            counts=Counter((e["timing"]["paper"]["t"],e["action"])for e in events)
            fields=dict(mode=q["mode"],game=game["game"],rule=rule,clips=game["clips"],samples=game["samples"],
                        total=len(events),kept=sum("base" in r["rules"]for r in events),
                        lost=sum("base"in r["rules"]and rule not in r["rules"]for r in rows),
                        new=sum("base" not in r["rules"]for r in events))
            fields.update({k+"_frames":game["kept"][rule][k] for k in STATES})
            for k in STATES:
                fields[k+"_at"]=sum(counts[k,a]for a in ACT)
                fields[k+"_known"]=sum(e["timing"]["paper"]["known"]==k for e in events)
                for a in ACT:
                    fields[k+"_"+a]=counts[k,a]
            require(fields["kept"]+fields["new"]==fields["total"],"event accounting")
            yield fields


def events_csv(q):
    for e in q["events"]:
        v=dict(mode=q["mode"],clip=e["clip"],game=e["game"],event=e["id"],type=e["action"],
               display_s=e["at"],lead_frames=e["start"],wait_frames=e["wait"],app_hz=q["hz"],
               min_votes=e["low"],max_votes=e["high"],votes_at=e["threshold"],span=e["available"],
               same_scene=e["sameScene"],gate_at=e["shown"],gate_known=e["known"],gate_path=e["path"])
        for rule in RULES:
            v[rule]=int(rule in e["rules"])
        for clock in CLOCKS:
            for field in EDGES:
                v[clock+"_"+field]=e["timing"][clock][field]
        yield v


def collect(tac,modes):
    output={}
    expected=ev.digest(),ev.version(),ev.app.revision(),ev.score.revision()
    for mode in modes:
        q=ev.validate(load(OUT/TAG/(mode+".json")))
        require((q["model"],q["code"],q["pipeline"],q["checked"])==expected and
                q["mode"]==mode and q["hz"]==ev.app.MODES[mode],"different revision")
        originals=[u for u in by_game(q) if u["rule"]=="base"]
        comparison=tac["years"]["2022"]["modes"][mode]
        require(len(originals)==q["games"] and len({r["game"] for r in originals})==len(originals),"games")
        for k in STATES:
            z=comparison["unlabelled"] if k=="unmarked" else comparison["byKind"][k]["all"]
            require(sum(r[k+"_frames"]for r in originals)==z["play"],"baseline active time")
            for a in ACT:
                require(sum(r[k+"_"+a]for r in originals)==z[a],"application count")
        output[mode]=q
    return output


def csv_files(summary):
    return {"event-gates.csv":[r for q in summary.values()for r in by_game(q)],
            "event-times.csv":[r for q in summary.values()for r in events_csv(q)]}

