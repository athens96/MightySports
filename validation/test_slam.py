"""Structural checks for tennis. Constructed point streams are never counted as games."""
from __future__ import annotations

from collections import defaultdict
import unittest

import slam_rules as s
import slam_points as p
import slam_index as ix


def play(board, winners):
    for winner in winners:
        board.step(s.Point(board.server,int(winner),1,0,0,{}))


def game(board,winner):
    play(board,[winner]*4)


def two_sets(event):
    b=s.Board(event,3,0)
    for i in range(2):
        for _ in range(6):
            game(b,i)
    for i in range(12):
        game(b,i%2)
    return b


class Rules(unittest.TestCase):
    def test_advantage_resets_and_multiple_break_points(self):
        b=s.Board("ausopen",3,1)
        play(b,"0001110")
        self.assertEqual(s.display(b.points),("AD","40"))
        play(b,"1")
        self.assertEqual(s.display(b.points),("40","40"))
        play(b,"00")
        self.assertEqual(b.games,[1,0])
        self.assertEqual(b.server,0)
        self.assertEqual((b.lines()[1]["bpFaced"],b.lines()[1]["bpSaved"]),(5,4))
        self.assertEqual(b.lines()[1]["SvGms"],1)

    def test_tb_receiver_starts_the_next_set(self):
        b=s.Board("frenchopen",5,0)
        for i in range(12):
            game(b,i%2)
        self.assertEqual(b.target,7)
        for server in [0,1,1,0,0,1,1]:
            self.assertEqual(b.server,server)
            play(b,"1")
        self.assertEqual(b.closed,[(6,7,0)])
        self.assertEqual(b.server,1)
        self.assertEqual([b.stats[i]["SvGms"]for i in range(2)],[6,6])
        self.assertEqual(sum(r["svpt"]for r in b.stats),55)
        self.assertEqual(sum(r["bpFaced"]for r in b.stats),0)
        self.assertEqual(b.key,(2,1,1))

    def test_final_in_melbourne(self):
        b=two_sets("ausopen")
        self.assertEqual(b.target,10)
        play(b,"0"*9+"1"*9+"0")
        self.assertIsNone(b.winner)
        play(b,"0")
        self.assertEqual((b.winner,b.closed[-1]),(0,(7,6,9)))
        with self.assertRaisesRegex(ValueError,"extra"):
            play(b,"1")

    def test_final_in_paris_has_no_tiebreak(self):
        b=two_sets("frenchopen")
        self.assertIsNone(b.target)
        for _ in range(3):
            game(b,0)
            game(b,1)
        game(b,0)
        self.assertEqual(b.games,[10,9])
        self.assertIsNone(b.winner)
        game(b,0)
        self.assertEqual(b.closed[-1],(11,9,None))
        self.assertEqual(b.winner,0)

    def test_source_orientation_and_retirement(self):
        self.assertEqual(s.ref_sets("6-7(8) 7-6(1) 11-9",1),[(7,6,8),(6,7,1),(9,11,None)])
        self.assertEqual(s.ref_sets("W/O",0),[])
        b=s.Board("ausopen",3,1)
        game(b,0)
        q=s.compare(b,defaultdict(str,{"score":"0-1 RET"}),1)
        self.assertTrue(q["partial"])
        self.assertIsNone(q["winner"])
        self.assertIsNone(q["exact"])
        with self.assertRaisesRegex(ValueError,"unknown score"):
            s.ref_sets("7:6",0)

    def test_unknown_serve_is_not_an_ace_or_double(self):
        b=s.Board("frenchopen",3,0)
        b.step(s.Point(0,0,None,None,None,{}))
        line=b.lines()[0]
        self.assertEqual(line["svpt"],1)
        self.assertTrue(all(line[k]is None for k in ("df","1stWon","2ndWon","1stIn","ace")))
        with self.assertRaises(ValueError):
            s.Point(0,2,None,0,0,{})


class Sheet(unittest.TestCase):
    roster=dict(player1_id="A",player2_id="B")

    @staticmethod
    def row(i,j,fault=False):
        return dict(point_ID=f"1_1_{i}_{j}",set_num="1",game_num="1",point_num=str(i),serve_num=str(j),
                    server_id="A",returner_id="B",point_winner_id="B",is_fault=str(int(fault)),
                    is_doublefault=str(int(fault and j==2)),is_ace="0")

    def test_never_count_a_first_fault_as_two_points(self):
        sheet=[self.row(1,1,True),self.row(1,2,True),self.row(2,2),self.row(3,1,True)]
        sheet.insert(1,dict(point_ID="NA",is_track_avail="False"))
        a,q=p.court_rows(self.roster,sheet)
        self.assertEqual(len(a),2)
        self.assertEqual([v.attempt for v in a],[2,2])
        self.assertEqual([v.double for v in a],[1,0])
        self.assertEqual((q["invalid"],q["firstFault"],q["secondOnly"],q["noDecision"]),(1,2,1,1))

    def test_wrong_order_and_duplicate(self):
        a=self.row(1,1)
        with self.assertRaises(ValueError):
            p.court_rows(self.roster,[a,a])
        with self.assertRaises(ValueError):
            p.court_rows(self.roster,[self.row(2,1),a])
        with self.assertRaises(ValueError):
            p.court_rows(self.roster,[a,self.row(1,2)])

    def test_opposite_order_does_not_swap_serve_attempts(self):
        a={(1,1,1):s.Point(1,1,2,1,0,{})}
        b={(1,1,1):s.Point(0,0,1,0,0,{})}
        q=p.common(a,b,1)
        self.assertEqual((q["same"],q["known"],q["attempt"]),(1,1,0))
        self.assertEqual(p.common(a,b,0)["same"],0)
        self.assertEqual(p.common(a,{(1,1,2):next(iter(b.values()))},1)["same"],0)

    def test_missing_identifiers_do_not_get_filled_from_summary(self):
        pos={"edition":["2020","ausopen","atp"],"reference":defaultdict(str,{"best_of":"5","score":"6-0 6-0 6-0"}),"order":{"beats":0}}
        r=dict(SetNo="1",GameNo="2",P1Score="15",P2Score="0")
        info,log=p.replay(pos,"beats",[s.Point(0,0,1,1,0,r)])
        self.assertFalse(info["flow"])
        self.assertFalse(info["verified"])
        self.assertIsNone(info["winner"])
        self.assertEqual(list(log),[(1,1,1)])

    def test_join_requires_unique_names_in_same_tournament(self):
        a=ix.alias("J. TEST")
        b=ix.alias("A. EXAMPLE")
        self.assertEqual(ix.alias("K.Kozlova"),"kbaindl")
        rows={"X":[("one",("Amber Example","John Test"))],"Y":[]}
        self.assertEqual(ix.unique(rows,"X",a,b),("one",1))
        self.assertIsNone(ix.unique(rows,"Y",a,b))
        rows["X"].append(("two",("Jane Test","Anne Example")))
        with self.assertRaisesRegex(ValueError,"ambiguous"):
            ix.unique(rows,"X",a,b)


if __name__=="__main__":
    unittest.main()

