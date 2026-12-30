"""Reconstruct five main-draw singles tournaments, point by point with no score corrections."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import re

FIELDS=("svpt","1stIn","1stWon","2ndWon","ace","df","SvGms","bpFaced","bpSaved")
TERMINATION=("regular","retired","walkover")
SOURCES=("beats","hawk","chart")


def finish(ref):
    if ref["score"]=="W/O":
        return "walkover"
    return "retired"if ref["score"].endswith(" RET")else "regular"


def final_target(tournament,best,number):
    if tournament not in ("ausopen","frenchopen")or best not in (3,5)or not 1<=number<=best:
        raise ValueError("no such set")
    return 7 if number<best else 10 if tournament=="ausopen"else None


def legal(a,b,threshold):
    return max(a,b)>=threshold and abs(a-b)>=2


def display(points,tie=False):
    a,b=points
    if tie:
        return str(a),str(b)
    if min(points)>=3:
        if abs(a-b)>1:
            raise ValueError("game has ended")
        return ("40","40")if a==b else ("AD","40")if a>b else ("40","AD")
    if max(points)>3:
        raise ValueError("impossible regular score")
    return ("0","15","30","40")[a],("0","15","30","40")[b]


def ref_sets(text,side):
    ans=[]
    if text=="W/O":
        return ans
    for v in text.removesuffix(" RET").split():
        m=re.fullmatch(r"(\d+)-(\d+)(?:\((\d+)\))?",v)
        if not m:
            raise ValueError("unknown score")
        a,b,loser=m.groups()
        ans.append((int(a),int(b),int(loser)if loser else None)if side==0
                   else (int(b),int(a),int(loser)if loser else None))
    return ans


@dataclass(frozen=True)
class Point:
    server:int
    winner:int
    attempt:int|None
    ace:int|None
    double:int|None
    row:dict

    def __post_init__(self):
        if (self.server not in (0,1)or self.winner not in (0,1) or self.attempt not in (None,1,2)
                or self.ace not in (None,0,1) or self.double not in (None,0,1)):
            raise ValueError("invalid point")


class Board:
    def __init__(self,event,best,first):
        final_target(event,best,1)
        if first not in (0,1):
            raise ValueError("invalid first server")
        self.event=event
        self.best=best
        self.first=first
        self.closed=[]
        self.sets=[0,0]
        self.games=[0,0]
        self.points=[0,0]
        self.games_done=0
        self.count=0
        self.winner=None
        self.stats=[Counter(),Counter()]
        self.unknown=[set(),set()]

    @property
    def key(self):
        return len(self.closed)+1,sum(self.games)+1,sum(self.points)+1

    @property
    def target(self):
        if self.games==[6,6]:
            return final_target(self.event,self.best,len(self.closed)+1)
        return None

    @property
    def server(self):
        # A tiebreak counts as one game. Its first server handles point 1,
        # then the players alternate in pairs, independent of court changes.
        switch=(sum(self.points)+1)//2 if self.target else 0
        return (self.first+self.games_done+switch)%2

    def step(self,point):
        if self.winner is not None:
            raise ValueError("extra point after match")
        target=self.target
        s=self.server
        w=point.winner
        a,b=self.points[s],self.points[1-s]
        line=self.stats[s]
        missing=self.unknown[s]
        line["svpt"]+=1
        if point.attempt is None:
            missing.update(("1stIn","1stWon","2ndWon"))
        else:
            line["1stIn"]+=point.attempt==1
            if w==s:
                line["1stWon"if point.attempt==1 else "2ndWon"]+=1
        for k,v in (("ace",point.ace),("df",point.double)):
            if v is None:
                missing.add(k)
            else:
                line[k]+=v
        if not target and b>=3 and b>a:
            line["bpFaced"]+=1
            line["bpSaved"]+=w==s
        self.points[w]+=1
        self.count+=1
        if not legal(*self.points,target or 4):
            return False
        loser=min(self.points)if target else None
        if not target:
            line["SvGms"]+=1
        self.games_done+=1
        self.games[w]+=1
        self.points=[0,0]
        if target or legal(*self.games,6):
            self.closed.append((*self.games,loser))
            self.sets[w]+=1
            self.games=[0,0]
            if self.sets[w]>self.best//2:
                self.winner=w
        return True

    def lines(self):
        return [{k:None if k in self.unknown[i]else self.stats[i][k] for k in FIELDS}for i in (0,1)]


def compare(board,ref,side):
    sets=ref_sets(ref["score"],side)
    status=finish(ref)
    decisive=status=="regular"
    exact=board.closed==sets
    games=[x[:2]for x in board.closed]==[x[:2]for x in sets]
    partial=None
    if status=="retired":
        observed=list(board.closed)
        if len(sets)>len(observed)or sum(board.games):
            observed.append((*board.games,None))
        partial=observed==sets
    lines=board.lines()
    checks={}
    for k in FIELDS:
        seen=same=error=0
        for i,v in enumerate(lines):
            gt=ref[("w_"if side==i else "l_")+k]
            if not gt or v[k]is None:
                continue
            seen+=1
            same+=int(gt)==v[k]
            error+=abs(int(gt)-v[k])
        checks[k]=[same,seen,error]
    return dict(terminal=board.winner is not None,sets=len(board.closed),ties=sum(s[2]is not None for s in board.closed),
        winner=board.winner==side if decisive and board.winner is not None else None,
        games=games if decisive else None,exact=exact if decisive else None,partial=partial,checks=checks)

