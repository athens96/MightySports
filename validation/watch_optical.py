"""Score what was actually shown on cached SoccerNet GSR 1.3 images.

Identity matching uses screen overlap only. Pitch distances, colour labels and
ball boxes are outcomes. They do not decide which player to score. The clip
mapping between arbitrary team names and left/right is for evaluation only.
"""

import argparse
from collections import Counter, defaultdict
import math
import hashlib
import json
from pathlib import Path
import subprocess

from common import CACHE, HERE, STUDIO, SOCCER, file_hash, load
import gs_match


def evaluate(cues, film):
    timeline = {row.observed["t"]: row for row in film}
    if len(timeline) != len(film):
        raise ValueError("duplicate sample time")
    roles, _ = gs_match.directions(film)
    total = Counter()

    def actor(label, marker):
        total[label + "s"] += 1
        match = positions.get(marker)
        if not match:
            return
        a, p = match
        total[label + "_box"] += 1
        if roles.get(a["side"]) != p[1] or p[1] == "?":
            return
        total[label + "_team"] += 1
        if not gs_match.eligible(row, a):
            return
        metres = gs_match.metres(a, p)
        if metres is None:
            return
        total[label + "_compared"] += 1
        total[label + "_2m"] += metres[0] <= 2
        total[label + "_5m"] += metres[0] <= 5

    for cue in cues:
        t = cue["captured"]
        row = timeline[t]
        if cue["t"] < t or cue["t"] < cue["at"] or row.observed["scene"] != cue["scene"]:
            raise ValueError("different camera or future frame")
        positions = {}
        for player in row.athletes:
            prediction = row.pairs.get(player["id"])
            if prediction is not None:
                positions[prediction[0]] = player, prediction
        total["cues"] += 1
        if cue["ball"]:
            ball = gs_match.ball(row)
            total["ball_drawn"] += 1
            total["ball_compared"] += ball["ball"]
            total["ball_hit"] += ball["ballHit"]
            total["ball_5px"] += ball["ball5"]
        if cue.get("owner") is not None:
            actor("owner", cue["owner"])
        seen = set()
        for pin in cue["pins"]:
            if pin["id"] in seen:
                continue
            seen.add(pin["id"])
            actor("pin", pin["id"])
            if pin.get("kind") == "option":
                actor("option", pin["id"])
    return total


def pointers(marks, film):
    """Score the human identity at each eligible label tick against the first
    video evidence for that sentence. No shirt or position helps match a box.
    """
    shots = {}
    for frame in film:
        f=frame.observed
        shots[f["t"]] = (f["scene"], {p[0]: k for k,p in frame.pairs.items()})
    total=Counter()
    groups={}
    for mark in marks:
        start, t, key=mark["origin"],mark["t"],mark["id"]
        if start>t or mark["scene"]!=shots[start][0] or mark["scene"]!=shots[t][0]:
            raise ValueError("inconsistent pointer")
        ref, now=shots[start][1].get(key), shots[t][1].get(key)
        total["label_ticks"]+=1
        total["label_boxes"]+=int(now is not None)
        group=groups.setdefault((start,key),[True,False])
        if ref is None or now is None:
            group[0]=False
            continue
        total["label_compared"]+=1
        total["label_same"]+=int(now==ref)
        if ref!=now:
            total["label_swapped"]+=1
            group[1]=True
    total["label_sequences"]+=len(groups)
    total["label_complete"]+=sum(full and not swap for full,swap in groups.values())
    total["label_changed"]+=sum(swap for _,swap in groups.values())
    return total


def pressure(calls,film):
    """Compare pressure candidates before and after the image-space check."""
    timeline={row.observed["t"]:row for row in film}
    roles,_=gs_match.directions(film)
    stats=Counter()
    for call in calls:
        row=timeline[call['t']]
        players={}
        for a in row.athletes:
            p=row.pairs.get(a["id"])
            if p is not None and roles.get(a["side"])==p[1] and gs_match.eligible(row,a):
                players[p[0]]=a
        owner=players.get(call["owner"])
        nearest=players.get(call["rival"])
        for name in (["close","screen"] if call["kept"] else ["close"]):
            stats[name+"_total"]+=1
            if not owner:
                continue
            rivals=[a for a in row.athletes if a["role"]=="player" and a["side"]!=owner["side"]
                    and gs_match.eligible(row,a)]
            if not rivals:
                continue
            gap=min(math.dist(owner["point"],r["point"]) for r in rivals)
            stats[name+"_compared"]+=1
            stats[name+"_true"]+=gap<=2.5
            if nearest in rivals:
                stats[name+"_pair"]+=1
                stats[name+"_pair_true"]+=math.dist(owner["point"],nearest["point"])<=2.5
    return stats


def marking(claims, film):
    """One vote per displayed tactic, not a vote per lingering video frame.

    This measures who was within the displayed radius, not who intended to
    mark a player. Reference players hidden in the image are out of scope.
    """
    timeline = {row.observed["t"]: row for row in film}
    roles, _ = gs_match.directions(film)
    total = Counter()
    for item in claims:
        prefix = item["surface"] + "_" + item["kind"]
        total[prefix+"_count"] += 1
        frame = timeline.get(item["captured"])
        if (frame is None or item["shown"] < item["captured"]
                or item["scene"] != frame.observed["scene"]):
            raise ValueError("marking base not visible yet")
        owner = next((p for p in frame.athletes if p["role"]=="player"
                      and gs_match.eligible(frame,p) and roles.get(p["side"])==item["side"]
                      and (pair:=frame.pairs.get(p["id"])) is not None
                      and pair[0]==item["id"] and pair[1]==item["side"]),None)
        if owner is None:
            continue
        gaps = sorted(math.dist(owner["point"],p["point"]) for p in frame.athletes
                      if p["side"] != owner["side"] and p["role"]=="player"
                      and gs_match.eligible(frame,p))
        if not gaps:
            continue
        total[prefix+"_seen"] += 1
        inside = sum(d<=6 for d in gaps)
        if item["kind"]=="tight":
            correct = gaps[0]<=2.5
            total[prefix+"_within3"] += gaps[0]<=3
        elif item["kind"]=="single":
            correct = inside==1
        elif item["kind"]=="near":
            correct = inside>=1
        elif item["kind"]=="group":
            correct = inside==item["n"]
            total[prefix+"_atleast"] += inside>=item["n"]
        elif item["kind"]=="loose":
            correct = gaps[0]>6
        else:
            raise ValueError("unknown marking category")
        total[prefix+"_right"] += correct
    return total


def residual(frame, ident, xy):
    p=frame.pairs.get(ident)
    if not p or len(p)!=9:
        return
    x,y=p[7:]
    if not math.isfinite(x) or not math.isfinite(y):
        raise ValueError("invalid ground coordinates")
    return frame.track(p), x-xy[0],y-xy[1]


def change(here,prev):
    if here and prev and here[0]==prev[0]:
        return math.hypot(here[1]-prev[1],here[2]-prev[2])


def registration(film,hz,before=None):
    """Count every eligible player. Score jumps in *error* across consecutive
    images, so a correctly tracked run isn't itself a camera jump. Paired
    results also require valid coordinates from both pipeline versions.
    """
    if before is not None and len(before)!=len(film):
        raise ValueError("missing comparison images")
    total=Counter()
    previous={}
    last=None
    for i,row in enumerate(film):
        t=row.observed["t"]
        old=before[i] if before is not None else None
        if old and (old.number!=row.number or old.observed["t"]!=t):
            raise ValueError("inconsistent frame index or clock")
        if last is not None and abs(t-last-1/hz)>.00021:
            previous={}
        current={}
        total["field_lines"]+=int(row.observed.get("fieldLines",False))
        for a in row.athletes:
            if not gs_match.eligible(row,a):
                continue
            ident=a["id"]
            total["pitch_ref"]+=1
            x=residual(row,ident,a["point"])
            y=residual(old,ident,a["point"]) if old else None
            current[ident]=(x,y)
            px,py=previous.get(ident,(None,None))
            if ident in previous:
                total["pitch_repeat"]+=1
            after=change(x,px)
            prior=change(y,py)
            for data,frame,step,prefix in ((x,row,after,"pitch_"),(y,old,prior,"before_")):
                if frame is None:continue
                total[prefix+"box"]+=int(ident in frame.pairs)
                if data:
                    total[prefix+"position"]+=1
                    for cutoff in (1,2,5,10):
                        total[prefix+str(cutoff)+"m"]+=int(math.hypot(*data[1:])<=cutoff)
                if step is not None:
                    total[prefix+"adjacent"]+=1
                    total[prefix+"jump"]+=int(step>2)
            if x and y:
                total["paired_position"]+=1
                a2=math.hypot(*x[1:])<=2
                b2=math.hypot(*y[1:])<=2
                total["paired_gained_2m"]+=int(a2 and not b2)
                total["paired_lost_2m"]+=int(b2 and not a2)
            if after is not None and prior is not None:
                total["paired_steps"]+=1
                total["paired_jump_before"]+=int(prior>2)
                total["paired_jump_after"]+=int(after>2)
        previous=current
        last=t
    return total


def paths(items,film):
    """Compare the selected start and end in the same physical frame.
    Screen boxes decide identities. Exclude observed switches, report missing
    middle labels separately. Keep synthetic all-player probes apart from
    real choices and commentary. Each interval is one case, not one per tick.
    """
    roles,_=gs_match.directions(film)
    idx={r.observed["t"]:i for i,r in enumerate(film)}
    data=[]
    for row in film:
        people={a["id"]:a for a in row.athletes}
        data.append({p[0]:(people[k],p) for k,p in row.pairs.items()})
    counts=Counter()
    for item in items:
        kind=item["kind"]
        i,j=idx[item["start"]],idx[item["end"]]
        if kind not in ("pick","card","probe","layout") or i>=j or item["ticks"]!=j-i+1 or any(
                row.observed["scene"]!=item["scene"] for row in film[i:j+1]):
            raise ValueError("inconsistent selected path")
        def add(key,value=1):
            counts[kind+"_"+key]+=int(value)
        add("paths")
        def locate(key,primary):
            found=[row.get(key) for row in data[i:j+1]]
            ids={entry[0]["id"] for entry in found if entry}
            if primary:
                add("both",bool(found[0] and found[-1]))
                add("swap",len(ids)>1)
                add("full",all(found) and len(ids)==1)
            if len(ids)!=1 or not (found[0] and found[-1]):return
            (a,p),(b,q)=found[0],found[-1]
            if not (gs_match.eligible(film[i],a) and gs_match.eligible(film[j],b)):return
            if not (gs_match.metres(a,p) and gs_match.metres(b,q)):return
            return a["side"],roles.get(a["side"])==p[1]==q[1],a["point"],b["point"],p[7:],q[7:]
        actor=locate(item["id"],True)
        if not actor:continue
        side,correct,a,b,x,y=actor
        add("compared")
        add("team",correct)
        vector=lambda p,q:[q[0]-p[0],q[1]-p[1]]
        expected,pred=vector(a,b),vector(x,y)
        error=math.dist(expected,pred)
        add("within1",error<=1)
        add("within2",error<=2)
        add("within3",error<=3)
        add("over5",error>5)
        add("error_mm",round(error*1000))
        if math.dist(x,y)>=2:
            add("moved")
            add("reversed",sum(v*w for v,w in zip(expected,pred,strict=True))<0)
        if item.get("rival") is None:continue
        add("rivals")
        rival=locate(item["rival"],False)
        if not rival:continue
        other,ok,c,d,u,v=rival
        add("dual")
        if not correct or not ok or other==side:continue
        add("space")
        max_error=max(abs(math.dist(a,c)-math.dist(x,u)),abs(math.dist(b,d)-math.dist(y,v)))
        add("space1",max_error<=1)
        add("space2",max_error<=2)
        predicted=math.dist(y,v)-math.dist(x,u)
        actual=math.dist(b,d)-math.dist(a,c)
        if abs(predicted)>=1.5:
            add("changes")
            add("opposite",predicted*actual<0)
    return counts


def lanes(calls,film):
    """Validate what the display counts, including absent and missed boxes.
    The exhaustive reference contains only labelled field players visible in
    the same band for this entire interval. A partial count can be supported
    even when it does not give the exhaustive numbers or their balance.
    """
    idx={row.observed["t"]:i for i,row in enumerate(film)}
    roles,_=gs_match.directions(film)
    score=Counter()
    side_rows=[]
    for f in film:
        visible={}
        for player in f.athletes:
            if player["role"]!="player" or not gs_match.eligible(f,player):continue
            y=player["point"][1]
            band=0 if y<68/3 else 2 if y>2*68/3 else 1
            visible[player["id"]]=(roles[player["side"]],band)
        side_rows.append((visible,{p[0]:(k,p[1]) for k,p in f.pairs.items()}))
    def balance(count):
        return int(count["H"]>count["A"])-int(count["H"]<count["A"])
    for c in calls:
        i,j=idx[c["start"]],idx[c["end"]]
        selected=c["players"]
        zone=c["index"]
        rows=side_rows[i:j+1]
        if zone not in (0,1,2) or i>=j or len(selected)<3 or len(set(selected))!=len(selected) or any(
                f.observed["scene"]!=c["scene"] for f in film[i:j+1]):
            raise ValueError("invalid or disconnected lane display")
        score["lane_calls"]+=1
        score["lane_shown"]+=len(selected)
        if any(not f.label["camera"] for f in film[i:j+1]):continue
        score["lane_compared"]+=1
        expected={k:s for k,(s,z) in rows[-1][0].items() if z==zone and all(
            sides.get(k)==(s,z) for sides,_ in rows)}
        actual=Counter(expected.values())
        score["lane_reference"]+=len(expected)
        evidence=0
        complete=True
        predicted=Counter()
        for key in selected:
            score["lane_actors"]+=1
            observed=[pairs.get(key) for _,pairs in rows]
            jerseys=[next(p[1] for p in f.observed["p"] if p[0]==key) for f in film[i:j+1]]
            if len(set(jerseys))>1 or jerseys[0] not in ("H","A"):
                raise ValueError("untracked player in lane count")
            team=jerseys[0]
            predicted[team]+=1
            matched={a[0] for a in observed if a}
            if len(matched)>1:
                score["lane_swap"]+=1
                complete=False
                continue
            if not all(observed):complete=False
            if not (observed[0] and observed[-1]):continue
            score["lane_matched"]+=1
            if expected.get(observed[-1][0])==team:
                evidence+=1
                score["lane_confirmed"]+=1
        score["lane_supported"]+=int(evidence==len(selected))
        score["lane_complete"]+=int(complete and evidence==len(selected))
        score["lane_exact"]+=int(actual==predicted)
        score["lane_balance"]+=int(balance(actual)==balance(predicted))
        score["lane_different"]+=int(balance(predicted)!=0)
        score["lane_wrong"]+=int(balance(actual)*balance(predicted)<0)
        score["lane_correct"]+=int(balance(predicted)!=0 and balance(actual)==balance(predicted))
    return score


def duels(pairs,film):
    idx={q.observed["t"]:i for i,q in enumerate(film)}
    roles,_=gs_match.directions(film)
    matched=[]
    for f in film:
        by_id={a["id"]:a for a in f.athletes}
        matched.append({p[0]:(by_id[k],p[1]) for k,p in f.pairs.items()})
    totals=Counter()
    def separation(t):
        positions={p[0]:p[7:] for p in film[t].observed["p"] if len(p)==9}
        return math.dist(positions[a],positions[b])
    for pair in pairs:
        i,j=idx[pair["start"]],idx[pair["end"]]
        a,b=pair["a"],pair["b"]
        kind=pair["kind"]
        if i>=j or a==b or any(f.observed["scene"]!=pair["scene"] for f in film[i:j+1]):
            raise ValueError("disconnected pair")
        if abs(separation(i)-pair["begin"])>.001 or abs(separation(j)-pair["now"])>.001:
            raise ValueError("different measured separation")
        if kind not in ("closing","opening","nearby"):
            raise ValueError("unknown spacing description")
        move=kind!="nearby"
        totals["pair_shown"]+=1
        totals["pair_moves"]+=move
        refs=[[q.get(k) for q in matched[i:j+1]] for k in (a,b)]
        if any(len({x[0]["id"] for x in group if x})>1 for group in refs):
            totals["pair_swap"]+=1
            continue
        if not all(track[0] and track[-1] for track in refs):continue
        totals["pair_boxes"]+=1
        totals["pair_full"]+=all(all(seq) for seq in refs)
        p,q=refs
        if p[0][0]["side"]==q[0][0]["side"] or any(roles.get(v["side"])!=s
                for track in refs for v,s in [track[0],track[-1]]):continue
        totals["pair_sides"]+=1
        if not all(gs_match.eligible(film[t],k[n][0]) for k in refs for t,n in ((i,0),(j,-1))):continue
        totals["pair_compared"]+=1
        x,y=[math.dist(p[n][0]["point"],q[n][0]["point"]) for n in (0,-1)]
        err=max(abs(pair["begin"]-x) if move else 0,abs(pair["now"]-y))
        totals["pair_1m"]+=err<=1
        totals["pair_2m"]+=err<=2
        if move:
            delta=(y-x)*(1 if kind=="opening" else -1)
            totals["pair_attempts"]+=1
            totals["pair_direction"]+=delta>0
            totals["pair_meaningful"]+=delta>=1
            totals["pair_deviation"]+=abs(pair["now"]-pair["begin"]-(y-x))>2
    return totals


def code_hash():
    files = [
        HERE / "watch_optical.py", HERE / "watch_optical.mjs", HERE / "gs_match.py",
        STUDIO / "tools/watch-audit.mjs", *sorted((STUDIO / "web").glob("watch*.mjs")),
        *sorted((SOCCER / "web").glob("*.mjs")),
    ]
    return hashlib.sha256("".join(map(file_hash, files)).encode()).hexdigest()


def validate(folder, vision_root=None):
    run = code_hash()
    folder.mkdir(parents=True, exist_ok=False)
    stats = defaultdict(Counter)
    seen = {}
    baseline=CACHE/"gamestate-vision"
    engines=set()
    for variant in ("detail", "standard"):
        inputs = (vision_root or baseline) / variant
        rows = subprocess.check_output(
            ["node", str(HERE / "watch_optical.mjs"), str(inputs)], timeout=300
        ).splitlines()
        if not rows:
            raise RuntimeError(f"no video predictions in {inputs}")
        for raw in rows:
            result = json.loads(raw)
            name = result["name"]
            clip = load(CACHE / "gamestate-labels" / name)
            vision = load(inputs / name)
            if vision["version"] != result["version"] or vision["version"]["source"] != clip["source"]:
                raise ValueError("source mismatch")
            if name in seen and variant in seen[name]:
                raise ValueError("duplicate clip")
            seen.setdefault(name, set()).add(variant)
            film = gs_match.align(clip, vision)
            engines.add(vision["version"]["engine"])
            reference=None
            if vision_root is not None:
                old=load(baseline/variant/name)
                if len(gs_match.same_inputs(old,vision))!=len(film) or len(old["rows"])!=len(film):
                    raise ValueError("different source frames")
                reference=gs_match.align(clip,old)
            cues = result["cues"]
            score = evaluate(cues, film)
            score.update(pointers(result['marks'],film))
            score.update(pressure(result['pressures'],film))
            score.update(marking(result['marking'],film))
            score.update(paths(result['paths'],film))
            score.update(lanes(result['zones'],film))
            score.update(duels(result['pairs'],film))
            score.update(registration(film,vision['version']['hz'],reference))
            if len(film) != result["stats"]["frames"] or score["cues"] != len(cues):
                raise ValueError("incomplete replay")
            score.update({k:result["stats"][k] for k in (
                "frames","reports","speech","duels","invalid","repeated18","underOne","underTwo")})
            score.update(clips=1, with_cues=int(bool(cues)))
            stats[variant].update(score)
            stats[variant + "-" + clip["split"]].update(score)
            with (folder / (variant + "-" + name)).open("x", encoding="utf8") as fp:
                json.dump(dict(predicted=result, score=score), fp, ensure_ascii=False, allow_nan=False)
        print(variant, dict(stats[variant]), flush=True)
    if len(engines)!=1 or any(len(versions) != 2 for versions in seen.values()) or run != code_hash():
        raise ValueError("source changed, or one variant did not run")
    with (folder / "summary.json").open("x", encoding="utf8") as fp:
        json.dump(dict(engine=run, detector=next(iter(engines)), clips=len(seen), results=stats),fp,ensure_ascii=False,indent=2)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--work", type=Path, required=True, help="새 결과 폴더")
    ap.add_argument("--vision",type=Path,help="같은 프레임으로 다시 분석한 결과")
    args=ap.parse_args()
    validate(args.work,args.vision)
