"""Check descriptions made from unregistered camera images.

'Masked' suppresses field coordinates in stored video detections. This stress
test is separate from native fallback on uncalibrated frames. Association with
the reference uses box IoU only. Distance is never an input to association.
"""
import argparse
import hashlib
import json
import math
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

import gs_match
from common import CACHE, HERE, SOCCER, STUDIO, file_hash, load
from tools.court_audit import _overlap


def crossing(claim, film, times, begin, end, pairs, verified, teams):
    """Reference foot points are image box bases, not predicted pitch positions.

    Distinct ball boxes are needed at all four anchor observations and at
    least one observed middle time. Missing labels never count as correct.
    """
    seen = [times.get(t) for t in claim["seen"]]
    kind = claim["kind"]
    if (len(seen) < 5 or any(i is None for i in seen) or seen != sorted(set(seen))
            or seen[:2] != [begin, begin+1] or seen[-2:] != [end-1,end]
            or claim["leave"] != claim["seen"][1] or claim["arrive"] not in claim["seen"][3:-1]
            or (kind == "link") != (claim["side"] == claim["other"])):
        raise ValueError("invalid screen trajectory")

    result = Counter(observations=len(seen))
    reference = {}
    for j in seen:
        counts = gs_match.ball(film[j])
        result["ball_frames"] += counts["ball"]
        result["box_hits"] += counts["ballHit"]
        result["expanded_hits"] += counts["ball5"]
        if counts["ball"]:
            x,y,w,h = next(q["box"] for q in film[j].label["objects"] if q["role"]=="ball")
            reference[j] = (x+w/2, y+h/2)
    result["complete_boxes"] = int(result["ball_frames"] == len(seen))
    result["inside_all"] = int(result["box_hits"] == len(seen))

    # A player may be fully visible despite having no *pitch* annotation.
    # Also report a separate camera-only comparison. Every box, identity,
    # side and ball observation must be present for that stricter image test.
    full_image = teams and result["complete_boxes"]
    if (verified or full_image) and set(seen[:2]+seen[-2:]).issubset(reference) and any(j in reference for j in seen[2:-2]):
        def foot(actor,j):
            x,y,w,h = pairs[actor][j-begin]["box"]
            return (x+w/2, y+h), h
        def near(actor,j):
            point, height = foot(actor,j)
            return math.dist(point,reference[j]) < height*.85
        def between(j):
            a,h1 = foot(0,j)
            b,h2 = foot(1,j)
            dx,dy = b[0]-a[0],b[1]-a[1]
            bx,by = reference[j][0]-a[0],reference[j][1]-a[1]
            length = math.hypot(dx,dy)
            if not length:
                return False
            progress = (bx*dx + by*dy)/length**2
            return .2 < progress < .8 and abs(dx*by - dy*bx)/length <= (h1+h2)/2
        first = all(near(0,j) for j in seen[:2])
        last = all(near(1,j) for j in seen[-2:])
        middle = any(j in reference and between(j) for j in seen[2:-2])
        if full_image:
            result["image_full"] = 1
            result["image_agreed"] = int(first and middle and last)
        if verified:
            result.update(checkable=1, from_foot=first, to_foot=last, between=middle,
                          traverse=int(first and middle and last))
    return {kind+"_"+k:v for k,v in result.items()}


def foot_points(claim,film,times,actors,roles,begin,end):
    """Test just the two photos. Never label the intervening play as a pass."""
    start=times.get(claim["at"])
    if start is None or not 0 <= start < begin or claim["previous"] == claim["a"] or any(
            film[j].observed["scene"] != claim["scene"] for j in range(start,begin)):
        raise ValueError("bad picture comparison")
    known=near=hits=relaxed=teams=0
    for i,track,team in ((start,claim["previous"],claim["previousSide"]), (end,claim["a"],claim["side"])):
        actor=actors[i].get(track)
        if not actor or roles.get(actor["side"]) != team:
            continue
        teams+=1
        ball=gs_match.ball(film[i])
        if not ball["ball"]:
            continue
        known+=1
        hits+=ball["ballHit"]
        relaxed+=ball["ball5"]
        a,b,w,h=actor["box"]
        u,v,x,y=next(q["box"] for q in film[i].label["objects"] if q["role"]=="ball")
        near+=math.dist([a+w/2,b+h],[u+x/2,v+y/2]) <= .85*h
    return dict(foot_shirts=int(teams==2),foot_known=int(known==2),foot_both=int(near==2),
                foot_strict=int(near==hits==2),foot_both_expanded=int(near==relaxed==2))


def on_line(a,b,c,max_distance):
    x,y = b[0]-a[0], b[1]-a[1]
    distance = math.hypot(x,y)
    if distance<=1e-6:
        return False
    u,v = c[0]-a[0], c[1]-a[1]
    fraction = (u*x+v*y)/distance**2
    return 0 < fraction < 1 and abs(x*v-y*u) <= max_distance*distance


def visible_line(players):
    def foot(p):
        x,y,w,h=p["box"]
        return [x+w/2,y+h]
    a,b,c=players
    return on_line(foot(a),foot(b),foot(c),.3*c["box"][3])


def screen_gap(claim, pairs, roles, film, indexes):
    """Do the annotated image boxes show the claimed horizontal change?

    Require both endpoint associations and reject any intervening switch.
    Report fully matched paths separately from those with gaps in association.
    None of these comparisons uses the inferred field coordinates.
    """
    if len(pairs)!=2 or any(not path[0] or not path[-1] for path in pairs):
        return {}
    ids=[path[0]["id"] for path in pairs]
    if ids[0]==ids[1] or any(any(a and a["id"]!=ref for a in path)
                             for ref,path in zip(ids,pairs,strict=True)):
        return {}
    gaps=[]
    for i in indexes:
        seen={a["id"]:a for a in film[i].athletes}
        if any(ref not in seen or roles.get(seen[ref]["side"])!=claim[key]
               for ref,key in zip(ids,("side","other"),strict=True)):
            return {}
        a,b=(seen[ref]["box"] for ref in ids)
        gaps.append(abs(a[0]+a[2]/2-b[0]-b[2]/2)*2/(a[3]+b[3]))
    delta=gaps[-1]-gaps[0]
    kind=claim["kind"]
    agreed={"mateClosing":delta<=-.5,"mateWidening":delta>=.5,
            "closing":delta<=-.5,"widening":delta>=.5,"spread":delta>=.5,
            "rejoined":delta<=-.5 and gaps[-1]<=1.65,"stayedNear":max(gaps)<=1.65,
            "stayedApart":min(gaps)>=1.95}[kind]
    continuous=all(all(path) for path in pairs)
    return {kind+"_endpoints":1,kind+"_visible":int(agreed),kind+"_continuous":int(agreed and continuous)}


def alongside(claim, pairs, roles, film, indexes, actors):
    """Measure displacement relative to other reference shirts in the image.

    Also report whether the pair really ran the same way on the ground.
    The latter is a separate diagnostic, never an input to the analysis.
    """
    anchors = claim["reference"]
    sign = claim["horizontal"]
    if (len(set(anchors))!=len(anchors) or set(anchors)&{claim["a"],claim["b"]} or
            len(anchors)<3 or sign not in (-1,1) or claim["side"]==claim["other"]):
        raise ValueError("bad neighbours")
    def matched(path):
        return (path[0] and path[-1] and
                all(not p or p["id"]==path[0]["id"] for p in path))
    if len(pairs)!=2 or not all(matched(p) for p in pairs):
        return {}
    ids = [p[0]["id"] for p in pairs]
    series = []
    for i in indexes:
        known = {p["id"]:p for p in film[i].athletes}
        if any(k not in known or roles.get(known[k]["side"])!=claim[name]
               for k,name in zip(ids,("side","other"),strict=True)):
            return {}
        series.append([known[k] for k in ids])
    def centre(p):
        return p["box"][0]+p["box"][2]*.5
    def relative(p,q):
        return (centre(p)-centre(q))*2/(p["box"][3]+q["box"][3])
    gaps = [relative(p,q) for p,q in series]
    result = {"shadow_endpoints":1}
    if all(gs_match.eligible(film[i],p) for i,people in zip(indexes,series,strict=True) for p in people):
        start, end = series[0],series[-1]
        vectors = [[v-u for u,v in zip(p["point"],q["point"],strict=True)]
                   for p,q in zip(start,end,strict=True)]
        lengths = [math.hypot(*v) for v in vectors]
        dot = sum(a*b for a,b in zip(*vectors,strict=True))
        result["shadow_field"] = 1
        result["shadow_travel"] = int(min(lengths)>=1)
        result["shadow_directed"] = int(min(lengths)>=1 and dot>.5*math.prod(lengths))
        result["shadow_together"] = int(max(math.dist(p["point"],q["point"]) for p,q in series)<=4)
    available = agreeing = continuous = 0
    for k in anchors:
        path = [actors[i].get(k) for i in indexes]
        if not matched(path):
            continue
        available+=1
        def movement(side):
            a,b = series[0][side],series[-1][side]
            return sign*((centre(b)-centre(path[-1]))-(centre(a)-centre(path[0])))*2 / (
                a["box"][3]+b["box"][3])
        if min(movement(0),movement(1))>=.25:
            agreeing+=1
            continuous+=all(path)
    if available<3:
        return result
    visible = agreeing>=3 and max(map(abs,gaps))<=1.9 and min(gaps)*max(gaps)>0
    result.update(shadow_references=1,shadow_visible=int(visible),
                  shadow_continuous=int(visible and continuous>=3 and all(all(path) for path in pairs)))
    return result


def support_angle(claim, pairs, roles, film, indexes, times):
    """Check all three team-mates for the whole interval. A fourth shirt
    is required only during the shorter baseline observation. Do not use a
    pitch label to recover a missing (or incorrect) camera observation.
    """
    start=times.get(claim["between"])
    if (len(pairs)!=4 or start not in indexes or start>indexes.stop-3 or
            claim["vertical"] not in (-1,1) or claim["side"]!=claim["companion"] or
            claim["other"]!=claim["side"] or claim["side"]==claim["marking"]):
        raise ValueError("invalid support angle")
    ids=[]
    paths=[pairs[0],pairs[1],pairs[3],pairs[2][start-indexes.start:]]
    for path in paths:
        if not path[0] or not path[-1] or any(p and p["id"]!=path[0]["id"] for p in path):
            return {}
        ids.append(path[0]["id"])
    if len(set(ids))!=4:
        return {}
    visible=ground=triangle=baseline=True
    def foot(p):
        x,y,w,h=p["box"]
        return [x+w/2,y+h]
    for i in indexes:
        frame=film[i]
        seen={actor["id"]:actor for actor in frame.athletes}
        keep=4 if i>=start else 3
        people=[seen.get(q) for q in ids[:keep]]
        if any(not p or p["role"]!="player" or roles.get(p["side"])!=claim[slot]
               for p,slot in zip(people,("side","other","companion","marking")[:keep],strict=True)):
            return {}
        a,b,c=map(foot,people[:3])
        if not a[0]<c[0]<b[0]:
            visible=False
        else:
            u=(c[0]-a[0])/(b[0]-a[0])
            visible &= (c[1]-a[1]-u*(b[1]-a[1]))*claim["vertical"]>=.35*people[2]["box"][3]
        if i>=start:
            visible &= visible_line([people[0],people[1],people[3]])
        if not all(gs_match.eligible(frame,p) for p in people):
            ground=False
            continue
        a,b,c=[p["point"] for p in people[:3]]
        height=abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/max(math.dist(a,b),.0001)
        triangle &= height>=2
        if i>=start:
            baseline &= on_line(a,b,people[3]["point"],2)
    return dict(angle_endpoints=1,angle_visible=int(visible),
                angle_continuous=int(visible and all(all(p) for p in paths)),
                angle_field_known=int(ground),angle_field_triangle=int(ground and triangle),
                angle_field_between=int(ground and baseline),angle_field=int(ground and triangle and baseline))


def lane_balance(claim, pairs, roles, film, indexes):
    """Compare horizontal balance on the reference images alone.

    Look up the two ends by the matched athlete IDs. The reference boxes
    remain usable across a temporarily missed association, but the stricter
    continuous count needs all the intervening observations too.
    """
    if len(pairs) != 3 or any(not path[0] or not path[-1] for path in pairs):
        return {}
    ids = [path[0]["id"] for path in pairs]
    if len(set(ids)) < 3 or any(any(p and p["id"] != ref for p in path)
                               for ref, path in zip(ids, pairs, strict=True)):
        return {}
    both = claim["kind"] in ("bothWider","bothCloser")
    if ((not both and claim["horizontal"] not in (-1, 1)) or
            claim["side"] != claim["other"] or claim["side"] == claim["marking"]):
        raise ValueError("invalid lane participants")
    key = claim["kind"] + "_"
    sections, ground = [], []
    left = claim.get("horizontal") == -1
    inside = True
    for i in indexes:
        frame = film[i]
        seen = {a["id"]:a for a in frame.athletes}
        if any(ref not in seen or roles.get(seen[ref]["side"]) != claim[k]
               for ref, k in zip(ids, ("side","other","marking"), strict=True)):
            return {}
        people = [seen[v] for v in ids]
        a, b, c = [p["box"][0] + p["box"][2]/2 for p in people]
        inside &= a < c < b
        if a >= b:
            return {key+"endpoints":1}
        if both:
            # Compare the two gaps separately. The whole flank can shift
            # relative to the centre without either end-to-end span changing.
            heights = [p["box"][3] for p in people]
            sections.append([c-a,b-c,2*(c-a)/(heights[0]+heights[2]),2*(b-c)/(heights[1]+heights[2])])
            if all(gs_match.eligible(frame,p) for p in people):
                ground.append([math.dist(people[2]["point"],p["point"]) for p in people[:2]])
            continue
        sections.append((c-a if left else b-c)/(b-a))
        if all(gs_match.eligible(frame,p) for p in people):
            ground.append(math.dist(people[2]["point"], people[0 if left else 1]["point"]))
    if both:
        sign = 1 if claim["kind"] == "bothWider" else -1
        def deltas(row):
            return [(after-before)*sign for before,after in zip(row[0],row[-1],strict=True)]
        gaps = deltas(sections)
        correct = inside and min(gaps)>0
        result = {key+"endpoints":1, key+"visible":int(correct),
                  key+"raw":int(inside and min(gaps[:2])>0),
                  key+"quarter":int(correct and min(gaps[2:])>=.25),
                  key+"continuous":int(correct and all(all(path) for path in pairs))}
        if len(ground)==len(sections):
            result[key+"field_known"] = 1
            result[key+"field"] = int(min(deltas(ground))>0)
        return result
    sign = 1 if claim["kind"] == "towardEdge" else -1
    edge, centre = (sections[-1], sections[0]) if sign > 0 else (sections[0], sections[-1])
    direction = centre - edge >= .1
    observed = inside and direction and edge < 1/3 <= centre < 2/3
    result = {key+"endpoints":1, key+"toward":int(direction), key+"visible":int(observed),
              key+"continuous":int(observed and all(all(path) for path in pairs))}
    if len(ground) == len(sections):
        result[key+"field_known"] = 1
        result[key+"field"] = int((ground[0]-ground[-1])*sign > 0)
    return result


def screen_squeeze(claim, paths, verified, teams, film, indexes):
    if (len(paths) != 3 or claim["side"] == claim["other"] or
            claim["marking"] != claim["other"]):
        raise ValueError("invalid flanking players")
    if not teams:
        return {}
    nearer = claim.get("nearer", 0)
    if nearer not in (-1, 0, 1):
        raise ValueError("invalid flank")
    narrower = True
    visible = True
    between = True
    complete = True
    for j, (p, left, right) in zip(indexes, zip(*paths, strict=True), strict=True):
        def center(person):
            x, _, w, _ = person["box"]
            return x + w/2
        visible &= center(left) < center(p) < center(right)
        if nearer:
            first, second = (left, right) if nearer < 0 else (right, left)
            start = abs(center(first) - center(p))
            end = abs(center(second) - center(p))
            narrower &= start < end and start/(first["box"][3] + p["box"][3]) < end/(second["box"][3] + p["box"][3])
        balls = [b for b in film[j].label["objects"] if b["role"] == "ball"]
        complete &= len(balls) == 1
        if complete:
            between &= center(left) < center(balls[0]) < center(right)
    results = dict(squeeze_visible=int(visible),
                   squeeze_ball_known=int(complete),
                   squeeze_ball_between=int(complete and visible and between))
    if nearer:
        results.update(squeeze_compared=1, squeeze_side_match=int(visible and narrower))
    if verified:
        distances = [math.dist(paths[0][-1]["point"], path[-1]["point"]) for path in paths[1:]]
        results.update(squeeze_both4=int(max(distances) <= 4),
                       squeeze_both6=int(max(distances) <= 6),
                       squeeze_either3=int(min(distances) <= 3))
    return results


def screen_support(claim, paths, verified, teams):
    kind=claim["kind"]
    if not teams or claim["side"]!=claim["other"] or claim.get("horizontal") not in (-1,1):
        return {}
    def middle(p):
        x,y,w,h=p["box"]
        return x+w/2
    first,second=paths[:2]
    sign=claim["horizontal"]
    if not all(sign*(middle(b)-middle(a))>0 for a,b in zip(first,second,strict=True)):
        return {}
    help_at=[second[-1]]
    prefix=kind+"_"
    results={}
    if kind=="bothSides":
        if len(paths)!=3 or claim.get("companion")!=claim["side"] or not all(
            middle(b)<middle(a)<middle(c) for a,b,c in zip(*paths,strict=True)):
            return {}
        help_at.append(paths[2][-1])
    if kind=="covered":
        if len(paths)!=3 or claim.get("marking")==claim["side"]:
            return {}
        if verified:
            results[prefix+"at_three"]=int(math.dist(second[-1]["point"],paths[2][-1]["point"])<=3)
    if verified:
        results[prefix+"near_help"]=int(all(math.dist(first[-1]["point"],b["point"])<=12 for b in help_at))
    if kind in ("closer","wider"):
        def gap(a,b):
            return abs(middle(a)-middle(b))*2/(a["box"][3]+b["box"][3])
        decrease=gap(first[0],second[0])-gap(first[-1],second[-1])
        if decrease*(1 if kind=="closer" else -1)<.5:
            return results
    results[prefix+"visible"]=1
    return results


def referees(frame):
    """Diagnostic only. Exclude anyone who could also match a player."""
    athletes = {p[0] for _, p in frame.allowed}
    unmatched = [p for p in frame.candidates if p[0] not in athletes]
    refs = [q["box"] for q in frame.label["objects"] if q["role"] == "referee"]
    if not refs or not unmatched:
        return set()
    boxes = [gs_match.actor_box(p) for p in unmatched]
    scores = _overlap(refs, boxes).max(axis=0)
    return {p[0] for p, score in zip(unmatched, scores, strict=True) if score >= .5}


def compare(claims, film):
    totals = Counter()
    times = {q.observed["t"]:i for i,q in enumerate(film)}
    if len(times) != len(film):
        raise ValueError("duplicate time")
    roles, _ = gs_match.directions(film)
    actors = []
    officials = {}
    for frame in film:
        actors.append({p[0]:a for a in frame.athletes if a["role"] in gs_match.PLAYERS
                       and (p:=frame.pairs.get(a["id"])) is not None})
    for claim in claims:
        begin = times.get(claim["since"])
        end = claim["index"]
        if begin is None or not (0 <= begin < end < len(film)):
            raise ValueError("wrong observation window")
        indexes = range(begin,end+1)
        if any(film[j].observed["scene"] != claim["scene"] for j in indexes):
            raise ValueError("different camera")
        kind = claim["kind"] + "_"
        totals[kind+"claims"] += 1
        ball = gs_match.ball(film[end])
        totals[kind+"ball"] += ball["ball"]
        totals[kind+"hit"] += ball["ballHit"]
        totals[kind+"expanded"] += ball["ball5"]
        slots = [("a","side")]
        if "b" in claim:
            slots.append(("b","other"))
        if "rival" in claim:
            slots.append(("rival","marking"))
        if "mate" in claim:
            slots.append(("mate","companion"))
        pairs = [[actors[j].get(claim[key]) for j in indexes] for key,_ in slots]
        changed = any(len({p["id"] for p in path if p}) > 1 for path in pairs)
        totals[kind+"changed"] += changed
        # A partial association can already disprove a shirt assignment.
        # Count it even if another participant is missing or is a goalkeeper.
        totals[kind+"keeper"] += any(p and p["role"]=="goalkeeper" for path in pairs for p in path)
        totals[kind+"team_error"] += any(
            roles[p["side"]] != claim[slot] for path,(_,slot) in zip(pairs,slots,strict=True)
            for p in path if p and p["side"] in roles)
        linked = not changed and all(all(path) for path in pairs)
        teams = linked and all(roles.get(p["side"]) == claim[slot]
                               for path,(_,slot) in zip(pairs,slots,strict=True) for p in path)
        verified = teams and all(gs_match.eligible(film[j],path[j-begin]) for j in indexes for path in pairs)
        if not linked:
            for j in indexes:
                if j not in officials:
                    officials[j] = referees(film[j])
            repeats = max(sum(claim[key] in officials[j] for j in indexes) for key, _ in slots)
            totals[kind+"referee"] += repeats >= 1
            totals[kind+"referee_repeated"] += repeats >= 2
        totals[kind+"linked"] += linked
        totals[kind+"teams"] += teams
        if claim["kind"] in ("mateClosing","mateWidening","closing","widening","spread","rejoined","stayedNear","stayedApart"):
            totals.update(screen_gap(claim,pairs,roles,film,indexes))
        if claim["kind"]=="shadow":
            totals.update(alongside(claim,pairs,roles,film,indexes,actors))
        if claim["kind"]=="angle":
            totals.update(support_angle(claim,pairs,roles,film,indexes,times))
        if claim["kind"] in ("towardEdge","towardMiddle","bothCloser","bothWider"):
            totals.update(lane_balance(claim,pairs,roles,film,indexes))
        if claim["kind"] in ("support","bothSides","covered","wider","closer"):
            totals.update(screen_support(claim,pairs,verified,teams))
        if claim["kind"]=="squeeze":
            totals.update(screen_squeeze(claim, pairs, verified, teams, film, indexes))
        if claim["kind"]=="foot":
            totals.update(foot_points(claim,film,times,actors,roles,begin,end))
        if claim["kind"] in ("link","contest"):
            totals.update(crossing(claim,film,times,begin,end,pairs,verified,teams))
        if claim["kind"] in ("between","lane"):
            visible = teams and all(visible_line(row) for row in zip(*pairs,strict=True))
            totals[kind+"visible"] += visible
            if verified:
                # Secondary ground-space diagnostic, not an implication
                # of the screen-only wording or an input to the detector.
                totals[kind+"field"] += all(
                    on_line(p["point"], q["point"], r["point"], 2)
                    for p,q,r in zip(*pairs,strict=True))
        if not verified:
            continue
        totals[kind+"confirmed"] += 1
        a = pairs[0]
        if ball["ball"]:
            box = next(o["box"] for o in film[end].label["objects"] if o["role"]=="ball")
            x,y,w,h = a[-1]["box"]
            gap = math.dist([x+w*.5,y+h],[box[0]+box[2]*.5,box[1]+box[3]*.5])
            totals[kind+"leg"] += gap <= .85*h
            totals[kind+"leg_seen"] += 1
        totals[kind+"move1"] += math.dist(a[-1]["point"],a[0]["point"]) >= 1
        if len(pairs) == 2:
            b = pairs[1]
            then = math.dist(a[0]["point"],b[0]["point"])
            now = math.dist(a[-1]["point"],b[-1]["point"])
            totals[kind+"near3"] += now <= 3
            totals[kind+"near4"] += now <= 4
            totals[kind+"far6"] += now > 6
            if claim["kind"] in ("mateClosing","mateWidening","closing","widening","spread","rejoined","wider","closer"):
                delta = (then-now) * (1 if claim["kind"] in ("mateClosing","closing","rejoined","closer") else -1)
                totals[kind+"direction"] += delta > 0
                totals[kind+"metre"] += delta >= 1
    return totals

def score_positions(claims, film):
    """Only check changes the user could see. Do not infer possession."""
    totals=Counter()
    teams,_=gs_match.directions(film)
    for claim in claims:
        i,end=claim["start"],claim["index"]
        steps=claim["points"]
        if (not 0<=i<end<len(film) or len(steps)<3 or not i<steps[0] or steps[-1]!=end
                or any(b!=a+1 for a,b in zip(steps,steps[1:]))
                or film[end].observed["t"]>claim["shown"] or
                film[steps[-1]].observed["t"]-film[steps[0]].observed["t"]<.18):
            raise ValueError("invalid second observation")
        for q in film[i:end+1]:
            if not q.observed.get("fieldLines") or q.observed["scene"]!=claim["scene"]:
                raise ValueError("discontinuous registration")
        totals["answers"]+=1
        coords=[]
        for j in (i,*steps):
            q=film[j]
            ball=gs_match.ball(q)
            totals.update(samples=1,annotated=ball["ball"],hits=ball["ballHit"],near=ball["ball5"])
            actual=[a for a in q.label["objects"] if a["role"]=="ball"]
            if len(actual)==1 and gs_match.eligible(q,actual[0]):
                coords.append(actual[0]["point"])
        if len(coords)!=1+len(steps):
            continue
        totals["compared"]+=1
        first=coords[0]
        kind=claim["kind"]
        def agreed(pos):
            change=abs(pos[1]-34)-abs(first[1]-34)
            return {"inside":change<0,"outside":change>0,
                    "along":abs(pos[1]-first[1])<=5 and abs(first[1]-34)>=14}[kind]
        totals["direction_match"]+=int(all(map(agreed,coords[1:])))
        label=claim["relative"]
        if label=="unclear":
            continue
        totals["relative"]+=1
        player=next((a for a in film[i].athletes if (p:=film[i].pairs.get(a["id"]))
                     and p[0]==claim["receiver"]),None)
        if player and teams[player["side"]]==claim["side"] and gs_match.eligible(film[i],player):
            totals["relative_compared"]+=1
            point=player["point"]
            gain=1 if label=="closer" else -1
            start=math.dist(point,first)
            totals["relative_match"]+=all((start-math.dist(point,k))*gain>0 for k in coords[1:])
    return totals


def score_lanes(claims,film):
    """Compare a suggestion with actual actor locations, not future passes.

    Count a displayed option even when the note happened to discuss another
    aspect. Score the language of direction only when viewers saw that line.
    """
    roles,_=gs_match.directions(film)
    totals=Counter()
    for claim in claims:
        i,kind=claim["index"],claim.get("direction")
        send,get=claim["sender"],claim["receiver"]
        side=claim["side"]
        if i<0 or i>=len(film) or send==get or side not in ("H","A"):
            raise ValueError("invalid participant")
        frame=film[i]
        if (not frame.observed["map"] or frame.observed["scene"]!=claim["scene"]
                or frame.observed["owner"]!=send or frame.observed["t"]>claim["shown"]):
            raise ValueError("invalid decision time")
        totals["options"]+=1
        totals["asked"]+=claim["asked"]
        if kind:
            begin=claim["since"]
            if (kind not in ("inside","outside","parallel") or not claim["asked"]
                    or not 0<=begin<i or any(film[j].observed["scene"]!=claim["scene"] for j in range(begin,i))):
                raise ValueError("invalid support observation")
            totals[kind]+=1
        ball=gs_match.ball(frame)
        totals["ball_annotated"]+=ball["ball"]
        totals["ball_hit"]+=ball["ballHit"]
        totals["ball_near"]+=ball["ball5"]
        def actors(q):
            ids={p[0]:a for a in q.athletes if (p:=q.pairs.get(a["id"]))}
            return ids.get(send),ids.get(get)
        pair=actors(frame)
        if not all(pair):
            continue
        totals["linked"]+=1
        if kind:
            totals[kind+"_linked"]+=1
        if any(roles[a["side"]]!=side for a in pair):
            totals["team_error"]+=1
            continue
        totals["team_match"]+=1
        if not kind or not all(gs_match.eligible(frame,a) for a in pair):
            continue
        totals[kind+"_comparable"]+=1
        a,b=(p["point"] for p in pair)
        diff=abs(a[1]-34)-abs(b[1]-34)
        valid={"inside":diff>0,"outside":diff<0,
               "parallel":abs(a[1]-b[1])<=3 and abs(a[0]-b[0])>=3}
        totals[kind+"_confirmed"]+=valid[kind]
        totals[kind+"_ball"]+=ball["ball5"]
        target=[p["id"] for p in pair]
        maintained=all([p and p["id"] for p in actors(film[j])]==target for j in range(begin,i))
        totals[kind+"_continuous"]+=maintained
        totals[kind+"_joint"]+=bool(maintained and valid[kind] and ball["ball5"])
    return totals


def validate(root,destination):
    destination.mkdir(parents=True,exist_ok=False)
    inputs = [HERE/"gs_match.py",HERE/"watch_screen_soccer.py",HERE/"watch_screen_soccer.mjs",
              STUDIO/"tools/watch-audit.mjs",*sorted((STUDIO/"web").glob("watch*.mjs")),
              *sorted((SOCCER/"web").glob("*.mjs"))]
    digest = hashlib.sha256("".join(file_hash(p) for p in inputs).encode()).hexdigest()
    combined = defaultdict(Counter)
    for variant in ("detail","standard"):
        path = root/variant
        lines = subprocess.check_output(["node",str(HERE/"watch_screen_soccer.mjs"),str(path)],
                                         timeout=480).splitlines()
        if not lines:
            raise ValueError("no clips")
        for line in lines:
            data = json.loads(line)
            source = load(path/data["name"])
            labels = load(CACHE/"gamestate-labels"/data["name"])
            if data["version"] != source["version"] or labels["source"] != data["version"]["source"]:
                raise ValueError("different game")
            film = gs_match.align(labels,source)
            scores = {"native-lanes":score_lanes(data["native"]["lanes"],film),
                      "native-positions":score_positions(data["native"]["positions"],film)}
            for kind,totals in scores.items():
                combined[kind+"-"+variant+"-"+labels["split"]].update(totals)
            for mode in ("masked","native"):
                for sample in ("opportunities","spoken"):
                    trial = data[mode]
                    kind = mode+"-"+sample
                    totals=compare(trial[sample],film)
                    totals.update(clips=1,frames=len(film),unmapped=trial["play"],boards=trial["boards"],
                                  outputs=len(trial[sample]),with_output=int(bool(trial[sample])))
                    scores[kind]=totals
                    combined[kind+"-"+variant+"-"+labels["split"]].update(totals)
            with (destination/(variant+"-"+data["name"])).open("x") as file:
                json.dump({"predicted":data,"scored":scores},file,ensure_ascii=False)
        print(variant,len(lines),flush=True)
    with (destination/"summary.json").open("x") as file:
        json.dump({"engine":digest,"counts":combined},file,ensure_ascii=False,indent=2)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source",type=Path)
    parser.add_argument("destination",type=Path)
    options=parser.parse_args()
    validate(options.source,options.destination)
