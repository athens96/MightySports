"""Public-data-free invariants for the independent rim/shot/assist audit."""
from __future__ import annotations
from functools import lru_cache
import unittest

import numpy as np

from test_assist import series,event,shot
import arc_data
import arc_pairs
import arc_pass
import arc_score
import arc_tune


def empty(t,period=1):
    return dict(clock=t,quarter=period)


def arc(t=719800,score=True):
    return dict(time=1200,scene=1,clock=t,quarter=1,positive=score,handler=33,
                team=1,attack=1,position=[1,0],release=800)


def target(success=1):
    return dict(shot(),success=success,x=10,y=0,chart=True)


class Pairing(unittest.TestCase):
    def test_period_and_edges(self):
        q=arc_pairs.align([empty(9510),empty(26000,2)],[empty(9010),empty(22500,2),empty(24500,1)])
        self.assertEqual([(p.call,p.ref)for p in q],[(0,0),(1,1)])
        self.assertEqual(arc_pairs.align([empty(25001)],[empty(21500)]),[])

    def test_ordered_and_one_to_one(self):
        c=[empty(3510),empty(2410)]
        r=[empty(4000),empty(2000)]
        z=arc_pairs.align(c,r)
        self.assertEqual([(a.call,a.ref)for a in z],[(0,0),(1,1)])
        self.assertTrue(z[0].ambiguous)
        # Looking at the scorer would favour the second reference.
        z=arc_pairs.align([dict(empty(3510),actor=12)],[dict(empty(2010),actor=99),dict(empty(2010),actor=12)])
        self.assertEqual([(a.call,a.ref)for a in z],[(0,0)])

    def test_independent_bruteforce(self):
        rng=np.random.default_rng(801)
        for _ in range(300):
            c=rng.integers(0,13,rng.integers(0,8)).tolist()
            r=rng.integers(0,13,rng.integers(0,8)).tolist()
            @lru_cache(None)
            def optimal(i,j):
                if i>=len(c)or j>=len(r):return (0,0)
                pair=max(optimal(i+1,j),optimal(i,j+1))
                d=abs(c[i]-r[j]-2)
                if d>4:return pair
                m,a=optimal(i+1,j+1)
                return max(pair,(m+1,a-d))
            got=arc_pairs.align(list(map(empty,c)),list(map(empty,r)),2,4)
            self.assertEqual((len(got),-sum(abs(p.raw-2)for p in got)),optimal(0,0))
            self.assertEqual([p.ref for p in got],sorted(set(p.ref for p in got)))

    def test_translation_does_not_change_alignment(self):
        c=[empty(11040),empty(10040)]
        r=[empty(9040)]
        for shift in (0,16000):
            z=arc_pairs.align([empty(q["clock"]+shift)for q in c],r,1500+shift)
            self.assertEqual(z[0].call,0)


class ArcMetrics(unittest.TestCase):
    def test_misses_are_not_eligible_goals(self):
        q=[arc()]
        goals=[target(0),target(1)]
        row=arc_score.evaluate(q,goals,[],"main")
        self.assertEqual((row["shots"]["tp"],row["scored"]["tp"],row["scored"]["fp"],row["scored"]["fn"]),(1,0,1,1))
        self.assertEqual(row["stats"]["ambiguous"],1)
        out=arc_pass.chain(q,goals,row["assignment"],[event()])
        self.assertEqual(out["verified"]["rates"]["fp"],1)
        self.assertEqual(out["verified"]["reasons"]["miss"],1)

    def test_free_throw_is_counted_as_false_alarm(self):
        row=arc_score.evaluate([arc()],[],[empty(719801)],"main")
        self.assertEqual((row["shots"]["fp"],row["scored"]["fp"],row["stats"]["nearFree"]),(1,1,1))

    def test_current_time_and_shooter(self):
        q=[arc()]
        labels=[target()]
        item=arc_score.evaluate(q,labels,[],"main")
        result=arc_pass.chain(q,labels,item["assignment"],[event()])
        self.assertEqual((result["core"]["namedRight"],result["verified"]["rates"]["tp"]),(1,1))
        q[0]["handler"]=11
        result=arc_pass.chain(q,labels,item["assignment"],[event()])
        self.assertEqual((result["anyPass"]["rates"]["tp"],result["verified"]["rates"]["tp"]),(1,0))
        result=arc_pass.chain(q,labels,item["assignment"],[event(when=1300)])
        self.assertEqual(result["anyPass"]["rates"]["pred"],0)

    def test_no_reuse_even_after_miss(self):
        calls=[arc(score=False),dict(arc(t=717500),time=3600)]
        goals=[target(0),dict(target(),clock=716000,id=5)]
        row=arc_score.evaluate(calls,goals,[],"main")
        result=arc_pass.chain(calls,goals,row["assignment"],[event()])
        self.assertEqual((result["anyPass"]["rates"]["pred"],result["core"]["named_reused"]),(0,1))

    def test_lost_scorer_and_mirror(self):
        self.assertEqual(arc_score.location(arc(),target()),0)
        self.assertEqual(arc_score.location(arc(),target(),True),2)
        self.assertIsNone(arc_score.location(arc(),dict(target(),chart=False)))

    def test_no_approach(self):
        t=series(np.arange(0,2500,40))
        rows,x,z=arc_data.extract(t)
        self.assertEqual(rows,[])
        arc_data.validate(rows,x,z)

    def test_suppression_never_crosses_scene(self):
        t=series(np.arange(0,1000,40))
        t["ball"][:]=[5.25,25,6.]
        t["ball"][5]=[5.25,25,9.98]
        t["ball"][9]=[5.25,25,10.05]
        t["ball"][13]=[5.25,25,10.2]
        scene=np.ones(len(t),dtype=int)
        ids,_=arc_data.approach(t,scene)
        self.assertIn(5,ids)
        self.assertNotIn(9,ids)
        scene[12:]=2
        ids,_=arc_data.approach(t,scene)
        self.assertIn(13,ids)

    def test_single_geometric_call_without_player(self):
        t=series(np.arange(0,2600,40))
        t["ball"][40]=[5.25,25,10]
        rows,x,z=arc_data.extract(t)
        arc_data.validate(rows,x,z)
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["handler"],0)
        self.assertIsNone(rows[0]["release"])

    def test_exact_grid_and_ties(self):
        rows=[dict(arc(),radius=.45)]
        votes={"plane":[[12,26,26]]}
        res=arc_tune.filtered(rows,votes,"plane",dict(attempt=80,make=50))
        self.assertTrue(res[0]["positive"])
        s=arc_tune.audit([("x",rows,votes,[target()])],"plane")
        self.assertEqual(len(s),15*13)
        self.assertEqual(max(s,key=arc_tune.criterion)["scored"]["f1"],1.)


if __name__=="__main__":
    unittest.main()

