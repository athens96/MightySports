"""Clock, matching and tactical-chain boundaries, using hand-checkable inputs."""
from __future__ import annotations

import unittest
from itertools import combinations,product

from common import rates
import footpass_clock as data
import footpass_score as m
import footpass_gap as gap
import successor as rx
import successor_audit as receipts


def ref(frame,code=2,no=7,team=0):
    return [frame,team,no,code,1,0]


def pred(frame,code=2,no=7,team=0,probability=.75):
    return [frame,team,no,code,probability]


def record(i,kind,player,stamp,period=1,team=1,**details):
    return dict(index=i,id=str(i),period=period,timestamp=stamp,player={"id":player},
                type={"name":kind},team={"id":team},**details)


class Reconciliation(unittest.TestCase):
    def test_inverted_ends(self):
        a={100:(1,7),201:(0,7),202:(0,2)}
        b={100:(0,7),201:(1,7),107:(0,8)}
        result=data.compare(a,b)
        self.assertEqual((result["shared"],result["rawMerged"],result["flipMerged"]),(2,2,0))
        self.assertEqual((result["players"],result["flipJoined"]),(4,2))
        self.assertEqual(data.actor("game_2_H2",ref(15,team=1)),(0,7))

    def test_unknown_mark_cannot_change_kind(self):
        with self.assertRaises(ValueError):
            data.event_counts([ref(4)],[(4,0,100)],100,False)

    def test_ambiguous_sample_rejected(self):
        with self.assertRaises(ValueError):
            data.pairs([ref(5),ref(6,no=2)],[(5,1,100),(6,1,100)])

    def test_one_to_one_is_by_confidence_then_distance(self):
        labels=[ref(10),ref(20)]
        attempts=[pred(14),pred(15,probability=.82)]
        self.assertEqual(m.link(labels,attempts,m.Bound()),{1:0,0:1})
        self.assertEqual(m.link(labels,attempts,m.Bound(delta=5)),{1:0})
        self.assertEqual(m.maximum(labels,attempts,m.Bound(delta=5))["pass"],2)

    def test_threshold_and_grouping(self):
        rule=m.Bound()
        r=[ref(15)]
        self.assertEqual(m.link(r,[pred(27,probability=.15)],rule),{0:0})
        self.assertFalse(m.link(r,[pred(28)],rule))
        self.assertFalse(m.link(r,[pred(14,probability=.1499)],rule))
        self.assertFalse(m.link(r,[pred(15,no=8)],rule))
        self.assertTrue(m.link(r,[pred(15,no=8)],m.Bound("side")))
        self.assertFalse(m.link(r,[pred(16,team=1)],m.Bound("side")))
        self.assertTrue(m.link(r,[pred(16,team=1)],m.Bound("act")))

    def test_maximum_against_enumeration(self):
        def brute(a,b):
            for count in range(min(len(a),len(b)),0,-1):
                for left,right in product(combinations(a,count),combinations(b,count)):
                    if all(abs(i-j)<=2 for i,j in zip(left,right,strict=True)):
                        return count
            return 0
        values=[v for n in range(4)for v in combinations((1,3,4,11,13,14),n)]
        rule=m.Bound(delta=2)
        for a,b in product(values,repeat=2):
            peak=m.maximum([ref(v)for v in a],[pred(v)for v in b[::-1]],rule)
            self.assertEqual(peak["pass"],brute(a,b),(a,b))

    def test_zero_population_not_scored(self):
        self.assertIsNone(rates(0,0,0)["f1"])


class Chains(unittest.TestCase):
    def setUp(self):
        self.basis=[ref(10),ref(85,1,9),ref(235,2,9),ref(310,1)]

    def test_return_needs_original_actor(self):
        steps=m.chains(self.basis)
        self.assertEqual(steps["return"],{(0,1,2,3)})
        self.assertEqual(len(steps["carry"]),2)
        self.basis[3][2]=11
        steps=m.chains(self.basis)
        self.assertFalse(steps["return"])
        self.assertEqual(steps["third"],{(0,1,2,3)})

    def test_one_frame_outside(self):
        self.basis[1][0]+=1
        self.assertEqual(m.chains(self.basis)["carry"],{(2,3)})
        self.assertFalse(m.chains(self.basis)["send"])

    def test_goal_attempt_is_not_a_second_pass(self):
        self.basis[2][3]=5
        q=m.chains(self.basis)
        self.assertEqual(len(q["shoot"]),1)
        self.assertFalse(q["send"])
        self.assertFalse(q["return"])

    def test_delayed_wrong_actor_and_tied_predictions(self):
        rows=[pred(88,1,9),pred(12),pred(10,7,8)]
        self.assertFalse(m.chains(rows)["carry"])
        self.assertFalse(m.chains([pred(12),pred(36,1,7)])["carry"])
        self.assertFalse(m.chains([pred(12),pred(36,1,8,1)])["carry"])
        self.assertFalse(m.chains([pred(12),pred(12,2,8),pred(17,1,9)])["carry"])

    def test_insert_breaks_an_otherwise_correct_pair(self):
        truth=self.basis[:2]
        calls=[pred(10),pred(12,8,10),pred(85,1,9)]
        links=m.link(truth,calls,m.Bound())
        tables,hits=m.sequence_scores(truth,calls,links,m.chains(truth),m.chains(calls))
        self.assertEqual((tables["carry"]["complete"],tables["carry"]["interrupted"]),(1,1))
        self.assertFalse(hits["carry"])
        barrier=gap.barrier(links,calls,m.chains(truth)["carry"],hits["carry"])
        self.assertEqual((barrier.total(),barrier["between"]),(1,1))

    def test_timestamp_ties_have_no_extra_credit(self):
        truth=self.basis[:2]
        calls=[pred(10),pred(10,3),pred(85,1,9)]
        links=m.link(truth,calls,m.Bound())
        self.assertEqual(gap.barrier(links,calls,m.chains(truth)["carry"],set())["tie"],1)

    def test_wait_does_not_move_winning_time(self):
        series=[pred(10,probability=.25),pred(12,probability=.94),pred(24),pred(37),pred(39)]
        packets=[(v[0],[v])for v in series]
        for wait in (True,False):
            out=list(gap.stream(packets,14,.15,wait))
            self.assertEqual(out,gap.batch(series[::-1],14,.15,wait))
            self.assertEqual(out[0],(series[1],24) if wait else (series[0],10))
            self.assertEqual(out[1][0],series[2])
        self.assertEqual(len(out),3)

    def test_low_score_does_not_start_a_batch(self):
        a=[pred(1,probability=.48),pred(13),pred(20,probability=.97)]
        self.assertEqual(gap.batch(a,14,.5,True),[(a[2],27)])


class Recipients(unittest.TestCase):
    def setUp(self):
        self.p=record(1,"Pass",7,"00:01:00.500",**{"pass":dict(length=23,recipient={"id":9})})
        self.c=record(4,"Carry",9,"00:01:03.500")
        self.r=record(3,"Ball Receipt*",9,"00:01:03.500")

    def scope(self,series):
        values=rx.game(series)
        return {q["mode"]:q for q in values if q["ms"]==3000 and q["cut"]=="main"}

    def test_identity_not_read_when_proposing(self):
        self.p["pass"]["recipient"]["id"]=12
        counts=self.scope([self.p,self.r,self.c])
        self.assertEqual((counts["carry"]["wrong"],counts["carry"]["proposed"]),(1,1))
        self.assertEqual(receipts.direct(self.p,self.c),(9,3000,True))

    def test_interruption_and_incomplete_pass(self):
        self.p["pass"]["outcome"]={"name":"Incomplete"}
        stop=record(2,"Interception",5,"00:01:01.000",team=2)
        data=[self.p,stop,self.c]
        counts=self.scope(data)
        self.assertEqual(counts["fewCarry"]["failedPick"],1)
        self.assertEqual(counts["carry"]["proposed"],0)
        measured=receipts.game(data,counts)
        self.assertEqual(measured["gains"]["carry"]["Interception"]["failedPick"],1)

    def test_period_interleaving(self):
        e=record(2,"Pass",5,"00:00:00.000",period=2,**{"pass":{"length":50}})
        data=[self.p,e,self.r,self.c]
        counts=self.scope(data)
        self.assertEqual(counts["carry"]["equal"],1)
        v=receipts.game(data,counts)["fields"]
        self.assertEqual((v["reopened"],v["firstIndex"],v["carry_equal"]),(1,3,1))

    def test_no_cross_half(self):
        self.c["period"]=2
        counts=self.scope([self.p,self.c])
        self.assertTrue(all(v["proposed"]==0 for v in counts.values()))

    def test_receipt_link_needs_both_directions(self):
        self.p["related_events"]=[self.r["id"]]
        self.p["pass"]["end_location"]=self.r["location"]=self.c["location"]=[3,6]
        marks={self.r["id"]:self.r}
        self.assertEqual(receipts.detail(self.p,self.c,marks)["allFields"],0)
        self.r["related_events"]=[self.p["id"]]
        self.assertEqual(receipts.detail(self.p,self.c,marks)["allFields"],1)

    def test_strict_and_wide_are_distinct(self):
        self.c["type"]["name"]="Shot"
        counts=self.scope([self.p,self.c])
        self.assertEqual(counts["carry"]["equal"],0)
        self.assertEqual(counts["touch"]["equal"],1)


if __name__=="__main__":
    unittest.main()
