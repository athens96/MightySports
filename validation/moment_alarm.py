"""Calibrate on an entirely separate competition sector, then replay the held fixtures."""
from __future__ import annotations

from collections import Counter
import time
from common import HERE, CACHE, guard, file_hash, load, save, rates
import moment_source as source
import moment_model as models
from moment_stream import observe, replay, CUTS, ARMS
from moment_hits import summarize
from moment_source import SECTORS, require

TAG = "moment-alarm-v2"


def version():
    return guard(TAG,[HERE/(n+".py") for n in ("moment_source","moment_model","moment_hits",
                                               "moment_stream","moment_alarm")] + [HERE/"MOMENTS.md"])


def record(arm, key):
    return CACHE / TAG / arm / (key+".json")


def rule(sector, arm):
    return CACHE / TAG / "rules" / (sector+"-"+arm+".json")


def signature(group, arm, rev):
    return dict(revision=rev, arm=arm, model=file_hash(models.header(group)), sector=group["held"])


def geometry(raw, votes, arm):
    allowed = [{k:r[k] for k in ("id","team","period","ms","app")} for r in raw["rows"]]
    return [observe(allowed,votes,team,arm) for team in (0,1)]


def test(cases, initial, cut, keep):
    runs = [replay(lines,team,initial[team],cut,keep) for team,lines in enumerate(cases)]
    alerts = sorted(runs[0][0]+runs[1][0], key=lambda u:(u["id"],u["team"]))
    return alerts,[q[1] for q in runs]


def pick(table):
    require(len(table)==len(CUTS) and [q["cut"] for q in table] == list(CUTS), "all voting criteria")
    key = lambda q: (2*q["target"]/(q["ref"]+q["pred"]) if q["ref"]+q["pred"] else 0.,
                     q["target"]-q["pred"],q["cut"])
    return max(table,key=key)["cut"]


def calibrate(group, manifest, arc, base, rev):
    tables = {a:{cut:Counter() for cut in CUTS} for a in ARMS}
    for key in group["tune"]:
        raw = source.read(key,base)
        votes = models.read(group,manifest,key,raw)
        for a in ARMS:
            signal = geometry(raw,votes,a)
            for cut in CUTS:
                calls,_ = test(signal,raw["initial"],cut,False)
                row = summarize(raw,calls)
                tables[a][cut].update({k:row[k] for k in ("ref","pred","time","target","both","swapped")})
    for a in ARMS:
        choices = [dict(cut=k,**counts) for k,counts in tables[a].items()]
        require(choices[-1]["pred"]==0 and len({v["ref"] for v in choices})==1, "calibration counts")
        save(rule(arc,a),dict(signature=signature(group,a,rev), settings=choices,
                  cut=pick(choices), trained=group["trained"], calibrated=group["calibrated"],
                  fit=len(group["fit"]), validation=len(group["tune"]), test=len(group["test"])))


def settings(arc, rev):
    params = {}
    for arm in ARMS:
        v = load(rule(arc,arm))
        require(v["signature"]==signature(models.split(arc),arm,rev) and v["cut"]==pick(v["settings"]),
                "not the selected setting")
        params[arm] = v
    return params


def read(key, arm, params, n):
    q = load(record(arm,key))
    require(q["key"]==key and q["signature"]==params["signature"] and q["cut"]==params["cut"] and
            len(q["signals"])==len(q["board"])==2 and all(len(v)==n for v in q["signals"]+q["board"]),
            "mismatched condition")
    return q


def run():
    start=time.monotonic()
    base, estimator, rev = source.version(), models.version(), version()
    for arc in SECTORS:
        group = models.split(arc)
        manifest = models.manifest(group,base,estimator)
        if not all(rule(arc,a).is_file() for a in ARMS):
            calibrate(group,manifest,arc,base,rev)
        policies = settings(arc,rev)
        print("tuned",arc,{a:v["cut"] for a,v in policies.items()},round(time.monotonic()-start,2),flush=True)
        total={a:Counter() for a in ARMS}
        for key in group["test"]:
            raw = source.read(key,base)
            outputs = models.read(group,manifest,key,raw)
            for a in ARMS:
                config = policies[a]
                if not record(a,key).is_file():
                    signals = geometry(raw,outputs,a)
                    calls, board = test(signals,raw["initial"],config["cut"],True)
                    result = summarize(raw,calls)
                    save(record(a,key),dict(signature=config["signature"],key=key,cut=config["cut"],signals=signals,
                                            alerts=calls,board=board,score=result))
                info = read(key,a,config,len(raw["rows"]))
                total[a].update({k:x for k,x in info["score"].items() if k!="delay"})
        print("held",arc,{a:dict(q) for a,q in total.items()},round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":
    run()

