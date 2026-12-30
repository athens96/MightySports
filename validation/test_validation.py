"""Small invariant and adversarial examples for the audit, separate from real-game results."""
from __future__ import annotations

import itertools
import math
import random
import unittest
from pathlib import Path

import numpy as np

from common import rates, ratio, summarize
from defence import interval_hits
from field_truth import GRID, PITCH, SEGMENTS, SN_RANGE, annotated, junction, warp
from kbo_rule_check import WALK_COUNTS, alternative
from matchers import assign, binary, pair, wing
from proball import ticks
from registration import report
from render import payload
from score_candidates import paired, summarize_pairs
from score_field import grid_score, line_residual, projected, shift
from score_kbo_lines import evaluate, ip_outs
from score_plans import rule
from study import table_cell
from verify_sources import validate_relative


class Scoring(unittest.TestCase):
    def test_empty_not_a_perfect_score(self):
        self.assertIsNone(ratio(0,0))
        self.assertIsNone(rates(0,0,3)["precision"])
        self.assertEqual(rates(0,0,3)["recall"],0.)
        self.assertIsNone(rates(0,2,0)["recall"])
        with self.assertRaises(ValueError):
            rates(2,1,4)
        a=summarize([rates(1,1,1),rates(0,9,4)])
        self.assertEqual((a["precision"],a["recall"]),(.1,.2))
        self.assertEqual(binary([(False,False)])["tn"],1)

    def test_assignment_maximizes_pairs_then_minimizes_distance(self):
        random_gen=random.Random(142)
        for m,n in itertools.product(range(1,5),repeat=2):
            for _ in range(12):
                costs=[[random_gen.choice([0,.01,.6,3,20,math.inf,math.inf]) for _ in range(n)] for _ in range(m)]
                def score(pairs):
                    accepted=[costs[i][j] for i,j in pairs if math.isfinite(costs[i][j])]
                    return -len(accepted),round(sum(accepted),7)
                expected=min(score(zip(a,b)) for a in itertools.permutations(range(m),min(m,n))
                             for b in itertools.permutations(range(n),min(m,n)))
                actual=assign(costs)
                self.assertEqual(score(actual),expected)
                self.assertTrue(all(math.isfinite(costs[i][j]) for i,j in actual))
        self.assertEqual(assign([]),[])

    def test_clock_roles_and_endpoints(self):
        p={"scene":1,"side":"H","track":1,"other":2,"from":3.6}
        label=dict(p,**{"from":3.})
        self.assertEqual(pair([p,p],[label]),[(0,0)])
        self.assertFalse(pair([p],[dict(label,scene=2)]))
        self.assertFalse(pair([p],[dict(label,track=2,other=1)]))
        self.assertFalse(pair([p],[dict(label,side="A")]))
        self.assertFalse(pair([p],[label],tol=.599))
        self.assertEqual(len(pair([p],[label],tol=.6)),1)
        run=dict(p,t=1.5,kind="overlap")
        truth=dict(p,start=1.,end=2.,kind="underlap")
        self.assertFalse(wing([run],[truth]))
        self.assertTrue(wing([run],[truth],exact=False))
        contact=dict(p,tick=21)
        counter=dict(label,a=1,b=20)
        self.assertFalse(interval_hits([contact],[counter]))
        self.assertEqual(len(interval_hits([contact,contact],[counter],pad=1)),1)
        self.assertTrue(interval_hits([dict(contact,tick=20)],[counter]))
        self.assertFalse(interval_hits([dict(contact,tick=20,other=3)],[counter]))

    def test_preserve_time_index(self):
        self.assertEqual(list(ticks(4,6,0)),[(i,0.) for i in range(4)])
        for n in (1,2,186,588):
            for fps in (25,30):
                for rate in (6,10):
                    s=list(ticks(n,rate,fps))
                    self.assertEqual(len(s),math.ceil(n*rate/fps))
                    for k,(i,t) in enumerate(s):
                        self.assertLessEqual(i/fps,k/rate+1e-9)
                        self.assertGreater((i+1)/fps,k/rate)
                        self.assertAlmostEqual(t,k/rate,4)
                        self.assertLess(i,n)

    def test_paired_changes_count_false_positives(self):
        ref=lambda i,n,call,hit:dict(i=i,n=n,call=call,hit=hit)
        a,b,c=ref(0,1,True,True),ref(1,1,False,False),ref(2,0,False,False)
        result=summarize_pairs([paired([(a,dict(a,hit=False)),(b,dict(b,call=True,hit=True)),(c,dict(c,call=True))])])
        self.assertEqual((result["lost"],result["gained"],result["emptyAfter"]),(1,1,1))
        self.assertEqual(result["before"]["recall"],result["after"]["recall"])
        self.assertLess(result["after"]["precision"],result["before"]["precision"])
        with self.assertRaises(ValueError):
            paired([(a,b)])


class Baseball(unittest.TestCase):
    def test_partial_and_held_seasons(self):
        line=dict(pa=1,ab=1,hits=0,hr=0,so=1,bbh=0,runs=0,rbi=0)
        refs={str(i):line for i in range(4)}
        got=dict(totals={"0":line,"1":dict(line,runs=None),"2":line},inHeld=["2"])
        data=evaluate(refs,got,"batters")
        self.assertEqual((data["active"],data["eligible"],data["complete"],data["exact"]),(4,3,2,2))
        self.assertEqual(data["fields"]["runs"]["known"],1)
        self.assertEqual(data["fields"]["rbi"]["known"],2)

    def test_reassignment_does_not_rewrite_predictions(self):
        self.assertEqual(WALK_COUNTS,{(2,0),(2,1),(3,0),(3,1),(3,2)})
        doc=dict(totals={"p":dict(bf=12,bbh=1),"r":dict(bf=3,bbh=2)})
        alt,events=alternative(doc,"pitchers",{"g"},[("g",77,2,1,"p","r"),("missing",1,3,2,"p","r")])
        self.assertEqual(doc["totals"]["p"]["bf"],12)
        self.assertEqual(alt["totals"]["p"],dict(bf=13,bbh=2))
        self.assertEqual(alt["totals"]["r"],dict(bf=2,bbh=1))
        self.assertEqual(len(events),1)
        self.assertEqual([ip_outs(x) for x in ("0","2/3","17","3 1/3","24 2/3")],[0,2,51,10,74])
        with self.assertRaises(ValueError):
            ip_outs("13.2")



class Geometry(unittest.TestCase):
    def test_compactness_boundary_and_missing_players(self):
        xy=np.zeros((13,2))
        xy[1:,0]=np.arange(12)*3
        xy[10,0]=30
        field=list(range(1,11))
        team=list(range(1,12))
        self.assertEqual(rule("compact",field,team,12,xy),(True,30.))
        xy[10,0]=30.01
        self.assertEqual(rule("compact",field,team,12,xy),(False,30.01))
        self.assertIsNone(rule("compact",field[:-1],team,12,xy))

    def test_perspective_regression_and_stationary_points(self):
        a=np.array([[.092,.003,-2.], [.004,.105,-3.],[0,.00021,1.]])
        b=np.array([[.091,.001,-1.], [.0001,.118,-2.],[0,.00031,1.]])
        h=np.array([[1.,0.,.9],[0.,1.,1.2],[0.,0.,1.]])
        pred=dict(matrix=h@a,state="play",marked=False,players=8,onBoard=7)
        actual=grid_score("A.jpg",pred,a)
        self.assertAlmostEqual(actual["fit"]["median"],1.5)
        self.assertEqual(actual["fit"]["hits"],actual["anchors"])
        self.assertEqual(actual["delta30"]["median"],0.)
        self.assertAlmostEqual(shift((a,h@a),(b,b))["median"],1.5)
        self.assertEqual(shift((a,h@a),(b,h@b))["median"],0.)
        self.assertTrue(shift((a,h@a),(b,None))["changed"])
        self.assertIsNone(shift((a,h@a),(b,None))["median"])
        q=report([actual,grid_score("B.jpg",dict(pred,matrix=None),b)])
        self.assertEqual(q["coverage"],.5)
        self.assertEqual(q["below"],{"1":0,"2":1,"5":1})

    def test_intersection_requires_both_segments(self):
        true=np.array([[2.,0.],[2.,2.]])
        other=np.array([[0.,0.],[1.,0.]])
        self.assertIsNone(junction(true,other,.1))
        np.testing.assert_allclose(junction(true,other,1.),[2.,0.])
        self.assertIsNone(junction(true,true,0.))
        self.assertIsNone(junction(true,np.zeros((2,2)),5.))
        h=np.diag([*list(PITCH / SN_RANGE),1.])
        marks={k:[dict(x=float(a/105),y=float(b/68)) for a,b in v] for k,v in SEGMENTS.items()}
        marks["Goal left crossbar"]=[dict(x=0.,y=.5),dict(x=.02,y=.7)]
        lines,pixels,ground=annotated(marks)
        self.assertEqual(len(pixels),22)
        self.assertEqual(projected(h,pixels,ground)["median"],0)
        self.assertEqual(line_residual(h,lines),0)
        self.assertAlmostEqual(float(abs(warp(h, pixels)-ground).max()),0.)

    def test_unlabeled_pictures_count_as_mapping_only(self):
        r=dict(anchors=0,mapped=True,marked=False,fit=None,state="play")
        q=report([r])
        self.assertEqual(q["mappingRate"],1.)
        self.assertIsNone(q["coverage"])
        self.assertIsNone(q["median"])


class Delivery(unittest.TestCase):
    def test_export_escapes_control_tokens(self):
        raw='</script><b>A & B</b>\\n'
        self.assertNotIn("<",payload(dict(value=raw)))
        for v in ("@data"," =1+1"," -item","+item","\\t=PAYLOAD".replace("\\t","\t")):
            self.assertTrue(table_cell(v).startswith("'"))
        self.assertEqual(table_cell(-1),-1)
        self.assertEqual(table_cell(None),"")
        with self.assertRaises(ValueError):
            table_cell(float("nan"))

    def test_replay_manifest_rejects_foreign_paths(self):
        e=dict(url="https://huggingface.co/datasets/public/example",digest="0"*64)
        validate_relative("skill/example.json",e)
        for name in ("/tmp/example","skill/../out","~/file","unknown/place","skill\\\\foo",""):
            with self.assertRaises(ValueError):
                validate_relative(name,e)
        for url in ("file:///tmp/document","https://example.invalid/data","http://huggingface.co/item"):
            with self.assertRaises(ValueError):
                validate_relative("skill/example.json",dict(e,url=url))


if __name__ == "__main__":
    unittest.main()

