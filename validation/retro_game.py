"""Convert real event groups via the existing scorer, then reload using the JS parser.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter
import contextlib
import json
import subprocess
import sys

from common import BASEBALL, HERE
from retro_ledger import (ROLES, SIDES, bases, comparison, completed, finishers,
                          hitter_turns, inning_key, lines, n, teams)
from retro_source import NOTICE, require

sys.path.insert(0, str(BASEBALL.parent/"scripts"))
import kbo_convert as scorer

PITCH_SYMBOLS={"B":"B","P":"B","I":"B","C":"T","M":"V","S":"S","Q":"S","L":"W",
               "R":"F","F":"F","X":"H","Y":"H"}
FIRST=(("single","single"),("double","double"),("triple","triple"),("hr","home_run"),
       ("k","strikeout"),("walk","walk"),("hbp","hit_by_pitch"),("xi","catcher_interference"),
       ("sh","sac_bunt"),("sf","sac_fly"),("roe","field_error"),("fc","fielders_choice"),
       ("gdp","double_play"),("tp","triple_play"),("othout","field_out"))
MODES=("turn","play")
STATES=("row","active","batter","arm","order","score","outs","canonical","credited",
        "identified","sourceRuns","reportedRuns","rbiKnown","rbiCorrect","missingScorer",
        "scoring","before","after","pitches","situations","midScore","partial","interrupted",
        "trailing","runnerMismatch","lastOut","middleWrong","absentRbi","rbiOver","rbiUnder")
REASONS=(("빠진 타석","gaps"),("이닝 순서","order"),("시작 점수","scoreBreak"),("점수 변화","scoreDiff"),
         ("아웃 수","range"),("시작 아웃","outs"),("아웃에서","startOut"),
         ("주자를 둔","placed"),("3아웃 전","unfinished"),("타순","lineup"))


class Decline(ValueError):
    pass


def terminal(row):
    if not completed(row):
        return None
    for flag,action in FIRST:
        if n(row,flag):
            return action
    if n(row,"ab") and n(row,"bip") and n(row,"outs_post")>n(row,"outs_pre"):
        return "field_out"
    raise Decline("unsupported")


def play_group(g,chunk,ix):
    # The converter consumes PA-level endpoints and an ordered list of observed throws.
    start=chunk[0]
    end=chunk[-1]
    side=n(start,"vis_home")
    final=terminal(end)
    opening=[n(start,"score_"+s) for s in SIDES]
    closing=[n(end,"score_"+s) for s in SIDES]
    closing[side]+=n(end,"runs")
    hits=sum(n(r,"runs") for r in chunk)
    require(all(inning_key(r)==inning_key(start) and r["batteam"]==start["batteam"] for r in chunk))
    v,h=teams(g)
    # No phantom pitch for an intentional walk, pickoff, or a balk.
    thrown=[(r,mark) for r in chunk for mark in r["_pitches"]]
    if not thrown:
        thrown=[(end,None)]
    for j,(r,mark) in enumerate(thrown,1):
        last=j==len(thrown)
        balls,strikes=(mark[1],mark[2]) if mark else (n(end,"balls"),n(end,"strikes"))
        if not (0<=balls<=3 and 0<=strikes<=2):
            raise Decline("count")
        # The end code is supplied by the play log, never the scorebook target.
        # Preserve the end participant for a final action without a physical pitch.
        actor=end if last else r
        if last and mark and (r["pitcher"],r["batter"])!=(end["pitcher"],end["batter"]):
            raise Decline("participant")
        nums=[n(r,"score_"+s) for s in SIDES]
        prior=start if j==1 else r
        row=dict(game_pk=g["gid"],game_date=start["date"],away_team=v,home_team=h,
                 inning=n(start,"inning"),inning_topbot="bot" if side else "top",
                 at_bat_number=ix,pitch_number=j if mark else 0,
                 batter=actor["batter"],pitcher=actor["pitcher"],
                 batter_name=actor["batter"],pitcher_name=actor["pitcher"],
                 balls=balls,strikes=strikes,outs_when_up=n(prior,"outs_pre"),
                 away_score=opening[0] if j==1 else nums[0],home_score=opening[1] if j==1 else nums[1],
                 post_away_score=closing[0] if last else nums[0],
                 post_home_score=closing[1] if last else nums[1],
                 post_outs=n(end,"outs_post") if last else n(r,"outs_pre"),
                 runs_scored=hits if last else 0,events=final if last else None,
                 pitch_result=PITCH_SYMBOLS.get(mark[0]) if mark else None,
                 _naver_pitch_name=None,release_speed_kmh=None)
        row.update({f"on_{i}b":b for i,b in enumerate(bases(prior,"pre"),1)})
        post=bases(end,"post") if last else bases(r,"pre")
        row.update({f"post_on_{i}b":b for i,b in enumerate(post,1)})
        yield row


def input_rows(g,groups):
    if g["htbf"]=="true":
        raise Decline("first")
    return [row for ix,seq in enumerate(groups,1) for row in play_group(g,seq,ix)]


@contextlib.contextmanager
def reader():
    with subprocess.Popen(["node", HERE/"retro_archive.mjs", BASEBALL/"public/analysis.mjs"],
              text=True, encoding="utf8", stdin=subprocess.PIPE, stdout=subprocess.PIPE) as client:
        def parse(game):
            client.stdin.write(json.dumps(game,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n")
            client.stdin.flush()
            data=json.loads(client.stdout.readline())
            if data.get("error")=="reference":
                raise Decline("parser")
            require(all(data[k]==game[k] for k in ("game","batters","pitchers")) and
                    len(data["states"])==len(game["events"]),"parse discrepancy")
            return data
        try:
            yield parse
        finally:
            client.stdin.close()
            if client.wait(timeout=45)!=0:
                raise RuntimeError("archive reader")


def convert(g,groups,parse):
    rows=input_rows(g,groups)
    seen={pid:pid for group in groups for r in group for state in ("pre","post")
          for pid in bases(r,state) if pid}
    try:
        doc=scorer.convert(rows,names=seen)
    except ValueError as e:
        for text,code in REASONS:
            if text in str(e):
                raise Decline(code) from e
        raise
    doc["game"].update(series="MLB", notes=[NOTICE, "MLB 경기 자료로 연결기를 시험한 사본입니다."])
    return parse(doc)


def audit_rows(g,groups,doc):
    # Each accepted row must be visible, including incomplete turns.
    f=Counter(dict.fromkeys(STATES,0))
    for group,row in zip(groups,doc["states"],strict=True):
        first,last=group[0],group[-1]
        side=n(last,"vis_home")
        inc=sum(n(r,"runs") for r in group)
        start=[n(first,"score_"+s) for s in SIDES]
        end=[n(last,"score_"+s) for s in SIDES]
        end[side]+=n(last,"runs")
        scored=sorted(p for r in group for p in finishers(r))
        credit=sum(n(r,"rbi") for r in group)
        before,after,inn,half,batter,pitcher,credited,rbi,slot,done,throws,pre,post,old,new=row
        require((inn,half)==(n(first,"inning"),"말" if side else "초"),"inning identity")
        f["row"]+=1
        f["partial"]+=int(not done)
        f["active"]+=int(done)
        f["interrupted"]+=int(bool(done)!=completed(last))
        f["score"]+=int(before==start and after==end)
        f["outs"]+=int(pre==n(first,"outs_pre") and post==n(last,"outs_post"))
        f["batter"]+=int(batter==last["batter"])
        f["arm"]+=int(pitcher==last["pitcher"])
        f["order"]+=int(slot==n(last,"lp"))
        f["before"]+=int(tuple(old)==bases(first,"pre"))
        f["after"]+=int((new==[None]*3) if post==3 else tuple(new)==bases(last,"post"))
        f["pitches"]+=throws
        f["situations"]+=int(throws==sum(len(r["_pitches"]) for r in group))
        if inc:
            f["scoring"]+=1
            f["midScore"]+=int(any(not completed(r) and n(r,"runs") for r in group))
            f["canonical"]+=int(len(scored)==inc)
            f["sourceRuns"]+=len(scored)
            f["reportedRuns"]+=len(credited)
            identified=scorer.UNKNOWN_SCORER not in credited
            f["identified"]+=int(identified)
            f["missingScorer"]+=int(not identified)
            f["credited"]+=int(identified and sorted(credited)==scored)
            f["rbiKnown"]+=int(rbi is not None)
            f["rbiCorrect"]+=int(rbi==credit)
            if identified and sorted(credited)!=scored:
                opening=set(bases(first,"pre"))|{batter}
                f["runnerMismatch"]+=int(bool(set(scored)-opening))
                f["trailing"]+=int(any(last[f"lob_id{i}"] for i in (1,2,3)))
                f["lastOut"]+=int(post==3)
                f["middleWrong"]+=int(len(group)>1)
            f["absentRbi"]+=credit if rbi is None else 0
            f["rbiOver"]+=int(rbi is not None and rbi>credit)
            f["rbiUnder"]+=int(rbi is not None and rbi<credit)
    return f


def evaluate(g, plays, ref, parse, mode):
    require(mode in MODES)
    groups=list(hitter_turns(plays)) if mode=="turn" else [[r] for r in plays]
    try:
        result=convert(g,groups,parse)
    except Decline as e:
        return dict(status=str(e))
    shown=result["game"]
    players={role:{(r["team"],r["name"]):r for r in result[role]} for role in ROLES}
    require(all(len(players[k])==len(result[k]) for k in ROLES),"duplicate identities")
    metrics=comparison(ref,players,app=True)
    card=audit_rows(g,groups,result)
    fresh=[list(line) for line in shown["innings"]]
    if fresh[1] and fresh[1][-1] is None:
        fresh[1].pop()
    official=[ref.lines[t] for t in teams(g)]
    require(tuple(shown[k] for k in ("away","home"))==teams(g) and shown["id"]==g["gid"])
    return dict(status="ok",score=tuple(shown["score"])==lines(g),
                winner=shown["winner"]==g["wteam"],innings=fresh==official,
                pitches=sum(r["pitches"] for r in result["pitchers"]),
                card=card,players=metrics)

