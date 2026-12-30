"""Time available to the operator, evaluated against independent labelled player tracks."""
from __future__ import annotations

from collections import Counter, defaultdict
import json
import subprocess

from common import OUT, HERE, SOCCER, file_hash, guard, load, save
import gs_readings as numbers
from gs_readings import app, ref, match, ocr
from gs_shots import label

TAG = "gamestate-identity"
DATA = OUT / (TAG + ".json")
FILTER = SOCCER / "web" / "match.mjs"
TIMES = (2, 5, 10, 20, 30)


def check(valid, message):
    if not valid:
        raise ValueError(message)


def signature():
    code = guard(TAG, [HERE / x for x in ("GAMESTATE_TIMING.md", "gs_identity.mjs", "gs_identity.py",
                    "gs_readings.py", "gs_match.py", "gs_shots.py", "gs_shirts.py", "gs_run.py",
                    "gs_reference.py")] + [FILTER])
    return dict(code=code, engine=app.version(), truth=ref.version(), reader=ocr.revision(),
                readings=numbers.revision(), inputs={k:file_hash(OUT / numbers.TAG / (k+".json"))
                                                     for k in app.MODES})


def review(records):
    response = subprocess.run(["node", str(HERE/"gs_identity.mjs"), str(FILTER)],
                              input=json.dumps(records, separators=(",", ":")).encode(),
                              stdout=subprocess.PIPE, check=True)
    return json.loads(response.stdout)


def evidence(frames, hints, checkpoint):
    """Retain only observations consumed by the product's suggestion filter."""
    return dict(frames=[dict(t=x["t"], state=x["state"], scene=x["scene"],
                            p=[r[:3] for r in x["p"]]) for x in frames],
                hints=hints, marks=[*TIMES, checkpoint])


def index_film(film):
    by_track = {}
    for f in film:
        seen = {r["id"]:r for r in f.athletes}
        for identity, box in f.pairs.items():
            key = f.observed["scene"], box[0], f.observed["t"]
            check(key not in by_track, "non-unique actor")
            by_track[key] = seen[identity]
    return by_track


def grade(film, hints, reviews, eligible, anchor, original):
    lookup = index_film(film)
    steps = {f.observed["t"]:i for i,f in enumerate(film)}
    check(len(steps)==len(film) and len(reviews)==len(TIMES)+1, "observation times")
    for t,item in zip((*TIMES,anchor),reviews,strict=True):
        check(item["last"]==max(j for moment,j in steps.items() if moment<=t)
              and item["shown"]==[i for i,h in enumerate(hints) if h["times"][-1]<=t],
              "review leaked or withheld a suggestion")
    correct = {}
    first = {}
    for i,h in enumerate(hints):
        state, actor = numbers.join(lookup, h["scene"], h["track"], h["times"], h["no"])
        if state in ("right","wrong"):
            first.setdefault(actor["id"],state)
            if state=="right":
                correct[i] = actor["id"]
    check([h["times"][-1] for h in hints]==sorted(h["times"][-1] for h in hints),
          "hints out of chronological order")
    end = set(correct.values())
    initial = {k for k,v in first.items() if v=="right"}
    check((len(end),len(first),len(correct),len(hints))==tuple(original[k]for k in
          ("rightTracks","reached","right","total")), "different application reference")
    def succeeded(item):
        return {correct[i] for i in item["shown"] if i in correct}
    result = {"sec"+str(k):len(succeeded(m)) for k,m in zip(TIMES,reviews[:-1],strict=True)}
    marker = reviews[-1]
    at = succeeded(marker)
    bound, stable = set(), set()
    last = marker["last"]
    for i in marker["shown"]:
        if correct.get(i) not in eligible:
            continue
        player = correct[i]
        show = hints[i]
        begin = steps[show["times"][-1]]
        def connected(f):
            box = f.pairs.get(player)
            return (f.observed["state"]=="play" and f.observed["scene"]==show["scene"]
                    and box is not None and box[0]==show["track"])
        if connected(film[last]):
            bound.add(player)
            if all(map(connected,film[begin:last+1])):
                stable.add(player)
    check(stable<=bound<=eligible & at<=eligible & end and initial<=end,"identity nesting")
    result.update(first=len(initial), recovered=len(end-initial), byEvent=len(at),
                  present=len(eligible), retrospective=len(end & eligible),
                  timely=len(at & eligible), attached=len(bound), stable=len(stable))
    return result, {"end":end, "stable":stable}


def pair(left,right):
    shared = {k:len(players & right[k]) for k,players in left.items()}
    return dict(sharedEnd=shared["end"], sharedStable=shared["stable"])


def stage(keys, mode, entries, sig):
    batch = []
    for k in keys:
        split = entries[k]["version"]["subset"]
        frames = app.read(mode,k,split,sig["engine"])["rows"]
        game = ref.read(k,split,sig["truth"])
        hints = ocr.read(k,split,mode,sig["reader"])["hints"]
        batch.append(evidence([r[-1] for r in frames],hints,label(game)["anchor"]))
    return review(batch)


def run():
    sig = signature()
    entries = {m:numbers.read(m,sig["readings"]) for m in app.MODES}
    keys = sorted(entries["standard"])
    check(keys==sorted(entries["detail"]),"paired recordings")
    summary = {}
    for j in range(0,len(keys),20):
        batch = keys[j:j+20]
        observed = {m:stage(batch,m,entries[m],sig) for m in app.MODES}
        for idx,k in enumerate(batch):
            split = entries["standard"][k]["version"]["subset"]
            game = ref.read(k,split,sig["truth"])
            t = label(game)["anchor"]
            image = game["rows"][round(t*1000)//40]
            eligible = {a["id"] for a in image["objects"]
                        if a["role"] in match.PLAYERS and a["jersey"] is not None}
            rows, seen = {}, {}
            for m in app.MODES:
                film = match.align(game,app.read(m,k,split,sig["engine"]))
                hints = ocr.read(k,split,m,sig["reader"])["hints"]
                prior = entries[m][k]["data"]["hint"]
                rows[m],seen[m] = grade(film,hints,observed[m][idx],eligible,t,prior)
            common = pair(seen["standard"],seen["detail"])
            for m in app.MODES:
                rows[m].update(common)
            summary[k] = rows
        print("checked",len(summary),flush=True)
    check(sig==signature(),"different identity analysis")
    save(DATA,dict(source=sig,clips=summary))


def attach(ground):
    obj = load(DATA)
    check(obj["source"]==signature() and len(obj["clips"])==len(ground["clips"]),
          "stale identity source")
    groups = defaultdict(Counter)
    for c in ground["clips"]:
        for m,metrics in obj["clips"][c["key"]].items():
            record = c["modes"][m]["shirts"]
            check(metrics["sec30"]==record["hint"]["rightTracks"], "incompatible numbering")
            record["clock"] = metrics
            for g in ("all",c["split"],"g"+c["game"]):
                groups[g,m].update(metrics)
    for g,summary in ground["groups"].items():
        for m in app.MODES:
            check(bool(groups[g,m]),"absent group")
            summary["modes"][m]["shirts"]["clock"] = dict(groups[g,m])


if __name__=="__main__":
    run()

