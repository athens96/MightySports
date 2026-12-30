"""Preserve availability, exclusions, geometric fits and evidence separately for each excerpt."""
from __future__ import annotations

import argparse
from collections import Counter
from pathlib import Path

from common import OUT, HERE, save, load, file_hash, guard
import pan_nodes as nodes
import pan_links as links
import pan_actor
import pan_evidence as video
from pan_nodes import require

TAG = "pan-link-report"
BASE = OUT / links.TAG / "scores.json"
RESULT = OUT / TAG / "summary.json"
METHODS = links.LABELS
TABLES = ("link-media", "link-halves", "link-field", "link-shift", "link-actors", "link-video")


def revision():
    return guard(TAG, [HERE / name for name in (
        "PAN_LINKS.md", "PAN_ACTORS.md", "pan_nodes.py", "pan_links.py", "pan_lens.py", "pan_actor.py",
        "pan_evidence.py", "pan_link_pack.py", "panorama_run.py", "panorama_score.py",
        "panorama_media.py", "wide_score.py", "wide_tracker.py", "wide_tiles.py")])


def panel_source():
    base = load(BASE)
    require(base["code"] == links.version() and base["records"] == links.records_list(), "alignment files")
    inputs = links.media.media()
    require([q["key"] for q in base["games"]] == list(inputs), "known clip list")
    for r in base["games"]:
        key = r["key"]
        require((r["markers"], r["actions"]) == nodes.edition(key, base["records"]),
                "different file availability")
    return inputs, base["games"]


def header(ready, code, keys):
    meta = dict(source=file_hash(BASE), code=code, input=file_hash(OUT / "panlinks-inputs.json"))
    if ready:
        meta.update(settings=file_hash(OUT / (video.wide.CHOICE + ".json")),
                    images={k: [file_hash(f) for f in (
                        video.app.path("standard", k), video.app.path("detail", k),
                        video.clock.target(k), video.wide.tiles.path(k),
                        video.wide.path(k))] for k in keys})
    return meta


def valid(r):
    require(r["markers"] == ("projection" in r) and r["actions"] == ("halves" in r) and
            (r["markers"] and r["actions"]) == ("alignment" in r), "availability")
    if r["markers"]:
        p = r["projection"]
        require(len(p["labels"]) == 16 and len(p["test"]) == p["total"]-16 and
                tuple(p["results"]) == METHODS, "landmarks")
        for v in p["results"].values():
            require(0 <= v["withinOne"] <= v["withinThree"] <= v["answered"] <= v["n"] ==
                    len(v["example"]) == len(p["test"]) and
                    sum(q is not None for q in v["example"]) == v["answered"], "reported projection")
    if r["actions"]:
        require(sum(q["nodes"] for q in r["halves"].values()) == r["total"] and
                sum(q["bas"] for q in r["halves"].values()) <= r["bas"] and
                all(q["linked"] <= min(q["bas"], q["nodes"]) for q in r["halves"].values()),
                "unpaired IDs")
        p = r["receivers"]
        require(sum(p.values()) == 2*p["reference"], "pass totals")
    a = r.get("alignment")
    if not a or not a["best"]:
        require(not r.get("actors"), "identity without alignment")
        return
    require(a["checked"]["n"] <= a["hidden"] and
            [q["delta"] for q in a["comparisons"]] == list(links.MOTION), "shifted evidence")
    for q in a["comparisons"]:
        require(q["before"]["n"] == q["after"]["n"] <= a["checked"]["n"] and
                q["same"] <= q["before"]["n"], "paired shift denominators")
        if q["delta"] == 0:
            require(q["before"] == a["checked"] == q["after"] and q["same"] == q["before"]["n"],
                    "origin")
    require(a["clear"] == bool(r.get("actors")), "wrong inclusion rule")
    if r.get("actors"):
        d = r["actors"]
        require(d["n"] == a["checked"]["n"] and d["passes"] == a["passes"]["both"]
                and d["rows"]["any"] == a["checked"]["withinThree"], "held-out rows")
        for k in ("rows", "pairs"):
            m = d[k]
            require(0 <= m["closest"] <= m["near"] <= min(m["known"], m["any"]), "actor proximity")
        if "video" in r:
            require(tuple(r["video"]) == video.ARMS and all(
                u["n"] == d["n"] and u["passes"] == d["passes"] for u in r["video"].values()),
                "screened situations")


def fields(d, prefix):
    return {prefix+k[0].upper()+k[1:]: v for k, v in d.items()}


def csv_files(data):
    out = {k: [] for k in TABLES}
    for r in data["games"]:
        base = {k: r[k] for k in ("key", "split", "pilot")}
        a = r.get("alignment") or {}
        meta = dict(**base, markers=r["markers"], events=r["actions"], width=r["width"], height=r["height"],
                    frames=r["n"], total=r.get("total"), bas=r.get("bas"), **fields(r.get("receivers", {}), "pass"))
        if r["markers"]:
            for kind, e in r["projection"]["results"].items():
                out["link-field"].append(dict(**base, method=kind, landmarks=r["projection"]["total"],
                    used=int(kind[4:]) if kind.startswith("flat") else 16,
                    **{k: v for k, v in e.items() if k != "example"}))
        for half, q in r.get("halves", {}).items():
            out["link-halves"].append(dict(**base, half=half, **q))
        if a:
            meta.update(tested=a["tested"], clear=a["clear"], proof=a["reliable"], margin=a["gap"],
                        **fields(a.get("best") or {}, "first"), **fields(a.get("alt") or {}, "alt"),
                        **fields(a.get("checked", {}), "hold"), **fields(a.get("passes", {}), "aligned"))
            for item in a.get("comparisons", []):
                out["link-shift"].append(dict(**base, proof=a["reliable"], offset=item["delta"], same=item["same"],
                                          **fields(item["before"], "original"), **fields(item["after"], "shifted")))
        out["link-media"].append(meta)
        if r.get("actors"):
            x = r["actors"]
            for t in x["controls"]:
                out["link-actors"].append(dict(**base, proof=a["reliable"], **x["learn"], events=x["n"],
                    participants=x["actors"], moments=x["sameTimes"], frames=x["distinct"], complete=x["passes"],
                    **fields(x["rows"], "event"), **fields(x["pairs"], "pass"),
                    **fields(x["alternative"], "alternative"), **fields(t, "time")))
            for kind, s in r.get("video", {}).items():
                out["link-video"].append(dict(**base, proof=a["reliable"], method=kind, events=s["n"],
                     complete=s["passes"], screenFrames=s["frames"], detections=s["observations"],
                     boxes=s["matches"], **fields(s["rows"], "event"), **fields(s["pairs"], "pass")))
    return {k + ".csv": rows for k, rows in out.items() if rows}


def summarize(matches, full):
    enabled = [r for r in matches if r.get("alignment", {}).get("clear")]
    for r in matches:
        valid(r)
    require(len(matches) == 10 and any(r["pilot"] and r.get("actors") for r in matches) and
            all(full == ("video" in r) for r in enabled), "panorama result set")
    return dict(games=matches, ready=full, clips=len(matches), landmarks=sum(r["markers"] for r in matches),
                eventTables=sum(r["actions"] for r in matches),
                eligible=sum(bool(r.get("alignment")) for r in matches), clear=len(enabled),
                proven=sum(r["alignment"]["reliable"] for r in enabled))


def usable(rows):
    return [r["key"] for r in rows if r.get("alignment", {}).get("clear")]


def build(ready):
    code = revision()
    inputs, rows = panel_source()
    if ready:
        video.wide.choice(inputs, video.wide.revision())
    stamp = header(ready, code, usable(rows))
    for r in rows:
        if not r.get("alignment", {}).get("clear"):
            continue
        m = inputs[r["key"]]
        a = r["alignment"]
        r["actors"] = pan_actor.assess(m, a)
        if ready:
            r["video"] = video.compare(m, a, video.bundle(m))
    result = summarize(rows, ready)
    require(header(ready, revision(), usable(rows)) == stamp, "changed source")
    if RESULT.is_file() and load(RESULT)["results"]["ready"] and not ready:
        raise ValueError("cannot replace a complete run with a partial one")
    save(RESULT, dict(header=stamp, results=result))
    return result


def collect(strict=True):
    doc = load(RESULT)
    d = doc["results"]
    rows = d["games"]
    have = d["ready"]
    require(doc["header"] == header(have, revision(), usable(rows)) and d == summarize(rows, have)
            and (not strict or have), "stale report")
    return d


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--partial", action="store_true")
    ready = not cli.parse_args().partial
    data = build(ready)
    require(collect(ready) == data, "reload")
    print({k:v for k, v in data.items() if k != "games"})
    print({k:len(v) for k, v in csv_files(data).items()})

