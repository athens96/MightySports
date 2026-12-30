"""Score only evidence shown in a spectator's commentary.

The separate JS reader consumes coordinates and the existing vision pass log.
This process opens the supplier's event annotations *after* predictions. A
match checks the source event, not tactical intent or the quality of advice.
"""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import subprocess

from common import HERE, RAW, SOCCER, STUDIO, file_hash, load
import dfl_retime
import endpoint_labels
import feeds
import matchers
import playback
import reference
import score_combinations


def code_hash():
    paths = [
        HERE/"watch_replay.mjs", HERE/"watch_passes.py", STUDIO/"tools/watch-audit.mjs",
        *sorted((STUDIO/"web").glob("watch*.mjs")),
        *sorted((SOCCER/"web").glob("*.mjs")),
    ]
    return hashlib.sha256("".join(map(file_hash, paths)).encode()).hexdigest()


def make_predictions(meta, frozen, visible, args, engine):
    key = meta["key"]
    arm = "observed" if visible else "all"
    name = f"{key}-{args.hz}-{arm}"
    sample = args.records/(name+".json.gz") if args.records else None
    stamp = dict(
        engine=engine,
        focus=args.focus,
        detections=file_hash(playback.path(key, args.hz, visible)),
        coordinates=file_hash(feeds.BASE/(key+".npz")),
        input=file_hash(sample) if sample else None,
    )
    target = args.work/(name+".json")
    if target.exists():
        cached = load(target)
        if cached["stamp"] != stamp:
            raise ValueError(f"선택한 실행 폴더에 다른 버전의 결과가 있습니다. {target}")
        return cached
    cmd = ["node", "--max-old-space-size=4096", str(HERE/"watch_replay.mjs")]
    raw = None
    if sample:
        cmd.append(str(sample))
    else:
        frames = list(playback.observations(meta, args.hz, visible))
        data = playback.record(meta, args.hz, frames, frozen["events"])
        raw = json.dumps(data, allow_nan=False, ensure_ascii=False, separators=(",",":")).encode()
        del data, frames
    if not sample:
        cmd.append('-')
    cmd.append(args.focus)
    report = json.loads(subprocess.check_output(cmd, input=raw, timeout=480))
    if report.get('focus') != args.focus:
        raise ValueError('해설할 팀이 다릅니다.')
    if report["summary"]["frames"] != frozen["counts"]["frames"] or report["summary"]["invalid"]:
        raise ValueError(f"재생 누락 또는 시간 역전 {name}")
    report["stamp"] = stamp
    with target.open("x", encoding="utf8") as stream:
        json.dump(report, stream, ensure_ascii=False, allow_nan=False)
    return report


def clocks(meta):
    """Always score the two DFL timing sources on their common events."""
    source = meta["source"]
    key = meta["key"]
    if source == "metrica":
        return {"metrica-endpoints": (endpoint_labels.fetch(meta)[0], True)}, None
    raw = reference.read(meta)
    initial = raw["passes"]
    if source == "dfl":
        aligned = dfl_retime.events(RAW/"sportec"/(key+".parquet"))
        _, pairs = dfl_retime.connect(meta, initial, aligned)
        methods = {
            "dfl-raw": (initial, False),
            "dfl-same-raw": ([a for a,_ in pairs], False),
            "dfl-same-sync": ([b for _,b in pairs], False),
        }
        if key in endpoint_labels.REREAD:
            methods["elastic-endpoints"] = (endpoint_labels.fetch(meta)[0], True)
        return methods, None
    if source != "skill":
        raise ValueError(source)
    ends, n = score_combinations.skill(meta)
    if n != len(initial):
        raise ValueError("SkillCorner 공급사 패스 수가 맞지 않습니다.")
    return {
        "skill-start": (initial,False),
        "skill-linked-start": (ends,False),
        "skill-linked-endpoints": (ends,True),
    }, raw["wings"]


def score_outlets(shown, evidence, linked):
    """Join each displayed reply to one proposal and the actual last leg.

    An alternate choice scores against the actual recipient, once. Matching
    the suggested player is tracked separately from matching reference data.
    """
    proposals = {}
    totals = Counter()
    for row in shown:
        play = row.get("play", {})
        if play.get("option") is not None:
            if play["attack"] != row["side"] or play["owner"] == play["option"]:
                raise ValueError("inconsistent option")
            proposals[row["scene"], row["side"], row["t"]] = play
            totals["outlets"] += 1
        if row.get("reply") != "패스 후보":
            continue
        q = proposals.pop((row["scene"], row["side"], row["answerAt"]),None)
        d = row.get("delivery")
        ids = row.get("ref")
        if not q or not d or not ids or d["step"] != 1 or d["side"] != row["side"]:
            raise ValueError("outlet answer without a matching question")
        key = ids[-1]
        actual = evidence[key]
        same = d["to"] == q["option"]
        if (same != bool(d.get("matched")) or q["owner"] != d["owner"] or d["owner"] == d["to"]
                or actual["track"] != d["owner"] or actual["other"] != d["to"]
                or actual["side"] != d["side"] or actual["scene"] != row["scene"]
                or abs(actual["from"]-d["contact"])>.0001 or abs(actual["t"]-d["received"])>.0001
                or row["answerAt"] > d["contact"]+.0001 or d["contact"] >= d["received"]
                or d["received"] > row["at"]+.0001 or actual["known"] > row["at"]+.0001
                or row["at"] > row["t"]+.0001):
            raise ValueError("incorrect comparison of proposed and actual passes")
        prefix = "outlet_same" if same else "outlet_other"
        totals["outlet_replies"] += 1
        totals["outlet_linked"] += key in linked
        totals[prefix] += 1
        totals[prefix+"_linked"] += key in linked
        totals["outlet_overlays"] += bool(row.get("overlay"))
        totals["outlet_distances"] += d.get("nearest") is not None
        totals["outlet_carries"] += d.get("carried") is not None
        totals["outlet_comparisons"] += d.get("beforeGap") is not None
    return totals


def score_flanks(shown, evidence, linked):
    """Require separate provider labels for the two receipts being compared."""
    requests, totals = {}, Counter()
    for row in shown:
        reply = row.get("reply") == "반대편 전개"
        p = row.get("flank")
        if not reply and not p:
            continue
        ids = row.get("ref", [])
        if (not p or not ids or p["id"] != ids[-1] or p["name"] not in ("왼쪽", "오른쪽") or
                abs(p["at"] - evidence[ids[-1]]["t"]) > .0001 or p["at"] > row["t"]):
            raise ValueError("unverified flank")
        if not reply:
            requests[row["scene"], row["side"], row["t"]] = p
            totals["flanks"] += 1
            continue
        first = requests.pop((row["scene"], row["side"], row["answerAt"]), None)
        if (not first or not row.get("pair") or first["name"] == p["name"] or
                [first["id"], p["id"]] != ids or ids[0] == ids[1] or
                evidence[ids[-1]]["from"] < row["answerAt"] or
                not row["answerAt"] < p["at"] <= row["answerAt"] + 10):
            raise ValueError("flank answer without both observed receipts")
        totals["flank_replies"] += 1
        totals["flank_linked"] += all(k in linked for k in ids)
    return totals


def score_triangles(shown, evidence, linked):
    """Only the actual receivers of confirmed passes can be scored.

    The dashed path is commentary. Record whether play differed, but never
    count an unchosen suggestion as a pass or as an error by the players.
    """
    prompts = {}
    totals = Counter()
    for row in shown:
        if row.get("triangle"):
            prompts[row["scene"], row["side"], row["t"]] = row["triangle"]["actors"]
            totals["triangles"] += 1
        if row.get("reply") != "삼각 패스":
            continue
        original = prompts.get((row["scene"], row["side"], row["answerAt"]))
        d = row.get("delivery")
        if not original or not d or d.get("side") != row["side"] or not row["answerAt"] < row["at"] <= row["t"]:
            raise ValueError("triangle answer for a different question")
        steps = d.get("step")
        if steps not in (1,2) or len(row.get("ref", [])) < steps:
            raise ValueError("no supported route")
        ids = row["ref"][-steps:]
        legs = [evidence[key] for key in ids]
        if (legs[0]["from"] < row["answerAt"] - .0001 or legs[0]["track"] != original[0]
                or legs[-1]["track"] != d["owner"] or legs[-1]["other"] != d["to"]
                or any(p["side"] != row["side"] or p["scene"] != row["scene"]
                       or p["known"] > row["at"] + .0001 for p in legs)
                or (steps == 2 and (legs[0]["other"] != original[1] or d["owner"] != original[1]
                                   or legs[0]["t"] > legs[1]["from"] + .0001))):
            raise ValueError("incorrect pass in comparison")
        same = steps == 2 and d["to"] == original[2]
        direct = steps == 1 and d["to"] == original[2]
        returned = steps == 2 and d["to"] == original[0]
        if (same != bool(d.get("matched")) or (steps == 1 and d["to"] == original[1])
                or direct != bool(d.get("direct")) or returned != bool(d.get("returned"))):
            raise ValueError("incorrect comparison to suggestion")
        agreed = all(p in linked for p in ids)
        totals["triangle_replies"] += 1
        totals["triangle_same"] += same
        totals["triangle_linked"] += agreed
        totals["triangle_same_linked"] += same and agreed
        totals["triangle_direct"] += direct
        totals["triangle_direct_linked"] += direct and agreed
        totals["triangle_returned"] += returned
        totals["triangle_returned_linked"] += returned and agreed
        totals["triangle_passes"] += steps
        totals["triangle_passes_matched"] += sum(p in linked for p in ids)
    return totals


def score_receipts(item, evidence, linked):
    space = item.get("space")
    if not space:
        return {}
    outcomes = []
    hits = 0
    for key, selected, receipt in zip(item["ref"],item["hits"],space["receipts"],strict=True):
        if not selected:
            if receipt:
                raise ValueError("a different pattern cannot enter the comparison")
            continue
        if not receipt:
            outcomes.append(None)
            continue
        leg = evidence[key]
        if abs(receipt["at"]-leg["t"])>.0001 or receipt["at"]>leg["known"]+.0001 or not 0<=receipt["gap"]<=126:
            raise ValueError("unsupported receipt")
        outcomes.append("near" if receipt["gap"]<=2.5 else "room" if receipt["gap"]>=4 else "between")
        hits += key in linked
    measured = list(filter(None,outcomes))
    total = len(measured)
    room,near = measured.count("room"),measured.count("near")
    if (total<3 or not outcomes[-1] or total!=space["covered"] or
            room!=space["room"] or near!=space["near"]):
        raise ValueError("missing or different spacing measurements")
    if outcomes[-3:]==["room","room","near"]:
        kind = "closed"
    elif outcomes[-3:]==["near","near","room"]:
        kind = "opened"
    elif room*4>=total*3 and outcomes[-1]=="room":
        kind = "room"
    elif near*4>=total*3 and outcomes[-1]=="near":
        kind = "tight"
    else:
        kind = "mixed"
    if kind!=space["kind"]:
        raise ValueError("incorrect reading of previous results")
    return {"flow_space":1,"flow_receipts":total,"flow_receipts_linked":hits,
            "flow_space_linked":int(total==hits),"flow_"+kind:1}


def score_passes(predicted, shown, labels, endpoints, flows=()):
    times = ("from", "t") if endpoints else ("from",)
    links = matchers.pair(predicted, labels, times=times, tol=.6)
    linked = {predicted[i]["id"]: labels[j] for i,j in links}
    evidence = {p["id"]: p for p in predicted}
    used = {item for row in shown for item in row.get("ref", [])}
    out = Counter(
        games=1, reference=len(labels), detected=len(predicted), matched=len(links),
        cited=len(used), cited_matched=sum(p in linked for p in used)
    )
    out.update(score_outlets(shown, evidence, linked))
    out.update(score_triangles(shown, evidence, linked))
    out.update(score_flanks(shown, evidence, linked))
    for item in flows:
        refs = item["ref"]
        if not 4 <= len(refs) <= 5 or len(refs) != len(set(refs)):
            raise ValueError("흐름에 사용한 패스 수가 맞지 않습니다.")
        for pid in refs:
            p = evidence[pid]
            if (p["side"] != item["side"] or p["scene"] != item["scene"] or
                p["known"] > item["at"] + 1e-6 or item["at"] > item["t"] + 1e-6):
                raise ValueError("흐름의 팀이나 시각이 맞지 않습니다.")
        out.update(score_receipts(item,evidence,linked))
        out["flows"] += 1
        out["flow_evidence"] += len(refs)
        out["flow_linked"] += sum(pid in linked for pid in refs)
        out["flows_fully_linked"] += all(pid in linked for pid in refs)
    for row in shown:
        ids = row.get("ref", [])
        if not ids:
            continue
        for key in ids:
            p = evidence[key]
            if p["known"] > row["t"] + 1e-6 or p["scene"]!=row["scene"] or p["side"]!=row["side"]:
                raise ValueError(f"공개 전 또는 다른 팀의 근거를 사용했습니다. {key}")
        out["cues"] += 1
        out["all_matched"] += all(key in linked for key in ids)
        last = linked.get(ids[-1])
        out["last_matched"] += bool(last)
        if row.get("reply"):
            out["followups"] += 1
            out["followup_last_matched"] += bool(last)
        if row["phase"] == "원투패스" and len(ids)>=2:
            out["one_two"] += 1
            prev = linked.get(ids[-2])
            if prev and last and prev["track"]==last["other"] and prev["other"]==last["track"]:
                if prev["from"] < last["from"]:
                    out["both_return_passes_matched"] += 1
        if row["phase"] in ("패스로 라인 돌파","수비 라인 우회"):
            out["line_cues"] += 1
            out["line_linked"] += bool(last)
            if last and last.get("line") is not None:
                out["line_scored"] += 1
                out["line_confirmed"] += last["line"]
    return out


def score_runs(shown, labels):
    runs = [dict(q["runner"], scene=q["scene"], side=q["side"], t=q["at"])
            for q in shown if q.get("runner")]
    return Counter(
        games=1, reference=len(labels), shown=len(runs),
        exact=len(matchers.wing(runs, labels)),
        runner_and_carrier=len(matchers.wing(runs,labels,exact=False)),
        runner=len(matchers.wing(runs,labels,exact=False,runner_only=True)),
    )


def score_direction(periods, directions):
    """Score sign by source, with an explicit denominator for missing signs."""
    halves = ("전반", "후반")
    if len(directions) != 2 or any(d not in (-1, 1) for d in directions):
        raise ValueError("expected both directions")
    if set(periods) - set(halves):
        raise ValueError("unknown period")
    c = Counter()
    for half,direction in zip(halves,directions,strict=True):
        if half not in periods:
            continue
        row = periods[half]
        shown = 0
        c.update(samples=row["samples"], wait=row["wait"])
        for source in ("keeper", "field"):
            left, right = row[source]
            if min(left,right,row["wait"]) < 0:
                raise ValueError("negative counts")
            shown += left+right
            wrong = left if direction == 1 else right
            c[source] += left+right
            c[source+"_wrong"] += wrong
            c["wrong"] += wrong
        c["shown"] += shown
        if shown+row["wait"] != row["samples"]:
            raise ValueError("missing observations")
    return c


def experiment(args):
    args.work.mkdir(exist_ok=True, parents=True)
    keys = args.games or ["M1","M2",*feeds.games()]
    if len(keys)!=len(set(keys)):
        raise ValueError("경기가 중복되었습니다.")
    engine = code_hash()
    results, totals = [], defaultdict(Counter)
    for key in keys:
        meta = load(feeds.BASE/(key+".json"))
        arms = [False,True] if meta["source"]=="skill" else [False]
        for visible in arms:
            frozen = load(playback.path(key, args.hz, visible))
            if (frozen["key"], frozen["rate"], frozen["visible"]) != (key, args.hz, visible):
                raise ValueError("검증 조건이 서로 다릅니다.")
            predicted = [q for q in frozen["events"] if q["type"]=="pass"]
            data = make_predictions(meta, frozen, visible, args, engine)
            labels, wing = clocks(meta)
            report = {name:score_passes(predicted, data["rows"], values, endpoints, data["flows"])
                      for name,(values,endpoints) in labels.items()}
            if wing is not None:
                report["skill-wings"] = score_runs(data["rows"], wing)
            fields = ("frames","reports","speech","cues","deferred","invalid","underOne","underTwo",
                      "repeated18","logged","highlighted","highlights","flows")
            report["timing"] = Counter({k:data["summary"][k] for k in fields})
            report["tones"] = Counter(data["summary"]["tones"])
            for room, denominator in (("map",None),("desk","reports"),("banner","cues")):
                arrows = score_direction(data["arrows"][room],meta["directions"])
                if denominator and arrows["samples"] != data["summary"][denominator]:
                    raise ValueError(f"누락된 방향 로그 {room}")
                report["arrows-"+room] = arrows
            for name, count in report.items():
                totals[name+("-visible" if visible else "")].update(count)
            results.append(dict(key=key, visible=visible, stamp=data["stamp"], results=report))
            print(key,visible,data["summary"]["cues"],data["summary"]["invalid"],flush=True)
    if engine != code_hash():
        raise ValueError("실행 도중 해설 엔진이 변경되었습니다.")
    with (args.work/"summary.json").open("x",encoding="utf8") as stream:
        json.dump(dict(rate=args.hz, engine=engine, games=results, totals=totals),
                  stream, ensure_ascii=False, allow_nan=False, indent=2)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work",type=Path,required=True,help="이 실험의 새 결과 폴더")
    parser.add_argument("--records",type=Path,help="선택 사항. 변환해 둔 재생용 좌표 JSON.gz 폴더")
    parser.add_argument("--hz",choices=(5,10),type=int,default=10)
    parser.add_argument("--games",nargs="+")
    parser.add_argument("--focus",choices=("H","A",""),default="",help="한 팀만 보려면 H 또는 A")
    experiment(parser.parse_args())
