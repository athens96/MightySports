"""Check possession audit boundaries without relying on archived footage or records."""
from __future__ import annotations

from itertools import combinations, product
import unittest

import probook_box as book
import possession_labels as labels
import possession_match as match
import possession_score as score
import possession_pack as pack
import possession_shuffle as shuffle


def brute(a,b):
    for n in range(min(len(a),len(b)), -1, -1):
        items = []
        for left,right in product(combinations(range(len(a)),n),combinations(range(len(b)),n)):
            pairs = set(zip(left,right,strict=True))
            if all(a[i] is not None and a[i]==b[j] for i,j in pairs):
                items.append(pairs)
        if items:
            return n,set.intersection(*items)


def shot(who,kind=2,made=True,helper=None):
    return dict(who=who,kind=kind,made=made,helper=helper)


def action(who,act,t,u,result="success"):
    return dict(who=who,act=act,start=t,end=u,result=result)


class Books(unittest.TestCase):
    def test_score_advance(self):
        self.assertEqual(book.increments((7,9),None),((7,9),(0,0)))
        self.assertEqual(book.increments((7,9),"7-9"),((7,9),(0,0)))
        self.assertEqual(book.increments((7,9),"10-9"),((10,9),(3,0)))
        for mark in ("7-8","8-11","11-9"):
            with self.assertRaises(ValueError):
                book.increments((7,9),mark)

    def test_shot_ledger(self):
        self.assertEqual(book.shot_text("J.Soto 3PT Jump Shot (A.Soo)",3)["helperShort"],"ASOO")
        self.assertEqual(book.shot_text("MISS J.Soto Free Throw 1 of 2",0)["kind"],1)
        self.assertFalse(book.shot_text("MISS J.Soto 3PT Jump Shot",0)["made"])
        for sentence,pts in (("MISS J.Soto Layup",2),("J.Soto Dunk",3),
                            ("J.Soto Free Throw 1 of 2 (A.Soo)",1)):
            with self.assertRaises(ValueError):
                book.shot_text(sentence,pts)

    def test_distinguish_exact_ambiguous_and_unknown(self):
        resolve=labels.lookup(["Séa Kim Jr.","Séo Kim II", "Seo Kim III"])
        self.assertEqual(resolve("Sea.Kim"),("suffix","Séa Kim Jr."))
        self.assertEqual(resolve("Sea Kim jr"),("direct","Séa Kim Jr."))
        self.assertEqual(resolve("Seo Kim"),("ties",None))
        self.assertEqual(resolve("#18"),("unknown",None))

    def test_video_clock_uses_frames(self):
        self.assertEqual(labels.ticks("12:59"),779)
        self.assertIsNone(labels.ticks("05:60"))
        with self.assertRaises(ValueError):
            labels.ticks("2:3")


class Chronology(unittest.TestCase):
    def test_all_small_sequences_against_enumeration(self):
        sequences = [v for n in range(4) for v in product(("A","B",None),repeat=n)]
        for a,b in product(sequences,repeat=2):
            self.assertEqual(match.mandatory(a,b),brute(a,b),(a,b))

    def test_clips_with_same_number_are_not_disambiguated_by_result(self):
        clips=[dict(index=i,shots=[j]) for j,i in enumerate((1,2,2,3))]
        rows=[shot(q) for q in "abcd"]
        got=match.compare(clips,rows,rows,"actor")
        self.assertEqual((got["count"],got["maximum"]),(3,4))
        self.assertEqual(got["fixed"],[(0,0),(3,3)])

    def test_two_matching_directions(self):
        clips=[dict(index=1,shots=[0,1,2])]
        observed=[shot("A",2,None),shot("B",2,True),shot("C",3,False)]
        refs=[shot("A",2,True),shot("B",3,False),shot("C",2,False)]
        self.assertEqual(match.compare(clips,observed,refs,"actor")["fixed"],[(0,0),(1,1),(2,2)])
        self.assertEqual(match.compare(clips,observed,refs,"result")["fixed"],[(1,0),(2,1)])

    def test_unknown_shooter_not_a_wildcard(self):
        self.assertEqual(match.mandatory([None,"A",None],[None,"A",None]),(1,{(1,1)}))
        self.assertEqual(match.mandatory(["B","B"],["B"]),(1,set()))

    def test_shuffle_distinguishes_same_success_and_same_pair(self):
        evidence=dict(pairs={"actor":{"fixed":[(1,1)]}},refs=[shot("x"),shot("y")],
                      shots=[shot("x"),shot("y"),shot("x")])
        out=shuffle.assess(evidence,"actor",dict(fixed=[(2,0)],count=1))
        self.assertEqual((out["original"],out["changed"],out["changedAgree"]),(0,1,1))


class Transfers(unittest.TestCase):
    def setUp(self):
        self.players={"a":dict(team="home"),"b":dict(team="home"),"x":dict(team="away")}
        self.release=action("a","PassBall",3,12)
        self.shoot=action("b","Layup",132,166,"made")

    def read(self,*actions):
        return match.last_pass([*actions,self.shoot],len(actions),self.players)

    def test_no_earlier_pass_used(self):
        self.assertEqual(self.read()["state"],"none")
        p=action("a","PassBall",16,20,"missed")
        self.assertEqual(self.read(self.release,p)["state"],"failed")

    def test_timing_window_edge(self):
        item=self.read(self.release,action("b","Dribble",13,132))
        self.assertEqual((item["delay"],item["dribble"]),(120,True))
        self.assertEqual([score.lane(x) for x in (0,60,61,120,121,300,301,480,481)],
                         ["1","1","2","2","5","5","8","8","later"])

    def test_opponent_and_other_touches(self):
        for who in ("x","b"):
            self.assertEqual(self.read(action(who,"HandOff",1,70))["state"],"wrongTeam")
        for who,label in (("a","Hold"),("b","Rebound")):
            self.assertEqual(self.read(self.release,action(who,label,13,18))["state"],"otherTouch")
        self.assertEqual(self.read(action(None,"InboundPass",4,7))["state"],"unresolved")

    def test_exit_if_clock_bad(self):
        for t,u,expected in ((4,None,"clock"),(4,3,"clock"),(4,133,"after")):
            self.assertEqual(self.read(action("a","HandOff",t,u))["state"],expected)

    def test_foul_and_unassigned_points(self):
        actions=[self.shoot,action("x","3ptShot",200,210,"foul"),
                 action(None,"FreeThrow",260,275,"made")]
        _,attempts,total=match.observations([dict(index=1,order=0,actions=actions)],self.players)
        self.assertEqual(total,dict(home=2,away=0,field=2,free=0,hold=1))
        self.assertEqual([r["made"] for r in attempts],[True,None])

    def test_assist_denominators(self):
        rows=[("a","a"),(None,None),("a","b"),(None,"a"),("a",None)]
        self.assertEqual(score.credit(rows),dict(goals=5,assisted=3,noOfficial=2,exact=1,
                                                  wrong=1,uncredited=1,shown=3))

    def test_do_not_pad_measurements_when_schema_is_bad(self):
        with self.assertRaises(ValueError):
            pack.levels([{"rows":10},{"units":5}])
        self.assertEqual(pack.zeros([{"rows":1},{"other":2}]),[{"rows":1,"other":0},{"rows":0,"other":2}])


if __name__=="__main__":
    unittest.main()
