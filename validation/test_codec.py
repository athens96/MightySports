"""Guard against misinterpreting similar content, sparse labels, or a paired change."""
from __future__ import annotations

import unittest
from unittest.mock import patch

import numpy as np

import racket_repeat as review
import codec_score as score
from common import rates


def frame(u=None,proposal=True):
    box = None if u is None else {"u":u,"v":.5,"source":"tennis"}
    proposals = [] if not proposal else [[.5,.5,"tennis"]]
    if u is not None and (not proposal or u!=.5):
        proposals.append([u,.5,"motion"])
    return dict(ball=box,candidates=proposals,t=0.,payload=0,status="play")


class TestContent(unittest.TestCase):
    def test_equal_and_unequal_clocks(self):
        a = dict(n=30,fps=30.)
        b = dict(n=36,fps=60.)
        left,right,_ = review.align(a,b,0)
        self.assertEqual(left.tolist(),list(range(18)))
        self.assertEqual(right.tolist(),list(range(0,36,2)))
        x,y,t = review.align(a,a,-500)
        self.assertEqual((x[0],y[0],t[0]),(15,0,0))
        self.assertEqual((x[-1],y[-1]),(29,14))
        x,y,t = review.align(a,a,500)
        self.assertEqual((x[0],y[0]),(0,15))

    def test_sparse_reference_never_treats_unknown_as_correct(self):
        q = review.locate(np.array([1.,2.,4.,1.,2.,3.,9.]),[
            (None,None), ((0,0),None), (None,(0,1)), ((10,5),(10,5)), ((0,10),(0,22))])
        self.assertEqual((q["run"],q["close"],q["within"]),(2,4,6))
        self.assertEqual((q["both"],q["d0"],q["d6"],q["d12"],q["median"]),(2,1,1,2,6))
        self.assertEqual(q["one"],2)
        empty = review.locate(np.array([1.,2.]),[])
        self.assertIsNone(empty["median"])

    def test_joint_exclusions_not_counted_twice(self):
        rows = {"a":3,"b":4,"c":5,"d":14}
        changes = list(review.variants(rows,("b","c")))
        self.assertEqual([len(q[1]) for q in changes],[4,3,3,2])
        self.assertEqual([sum(q[1]) for q in changes],[26,22,21,17])
        with self.assertRaises(ValueError):
            next(review.variants(rows,("c","x")))

    def test_exclusion_counts_tamper_detection(self):
        results = []
        for m,k in [("auto","ball12"),*((v,t) for v in ("auto","detail") for t in ("ball8","hit","side"))]:
            which = int(k!="ball12")
            ids = review.PRIMARY[which]
            population = (401,95)[which]
            label = ("rack","tracknet")[which]
            for skip,left in review.variants({ids[0]:5,ids[1]:8,"other":12},ids):
                n = sum(left)
                results.append(dict(mode=m,task=k,source=label,skip=skip,clips=population-3+len(left),
                                    **rates(n,n+5,n+8)))
        review.check_effects(results)
        results[2].update(rates(13,18,21))
        with self.assertRaises(ValueError):
            review.check_effects(results)


class TestCodec(unittest.TestCase):
    def test_interior_gaps_only(self):
        gaps = score.gap_runs([0,1,0,1,0,0,1,0,0,0,1,0,0,1,0])
        self.assertEqual(gaps,dict(gap1=1,gap2=2,longer=1))
        self.assertFalse(any(score.gap_runs([0,0,0]).values()))

    def test_visible_to_no_output_wrong_and_hidden(self):
        truth = {k:(int(k!=3),960.,540.) for k in range(4)}
        frames = [frame(.5),frame(None,False),frame(.6),frame(.5)]
        for j,r in enumerate(frames):
            r["t"]=j/30
        q = score.measure({"fps":30},truth,frames)
        self.assertEqual([q[x] for x in ("tp","pred","ref","far","missed","spurious","offered")],[1,3,3,1,1,1,2])
        q["far"]+=1
        with self.assertRaises(ValueError):
            score.verify_metric(q)

    def test_source_effect_and_candidate_effect_differ(self):
        a = [frame(.5),frame(.1),frame(.5),frame(None,False),frame(None,False)]
        b = [frame(.5),frame(.5),frame(None,False),frame(None,False),frame(.4)]
        truth = {k:(1,960.,540.)for k in range(4)}
        q = score.paired(truth,a,b)
        self.assertEqual([q[k]for k in ("joint","first","second","neither")],[1]*4)
        self.assertEqual((q["firstOffer"],q["secondOffer"]),(1,0))
        self.assertEqual([q[k]for k in ("left","right","together","apart","absent")],[1]*5)

    def test_preserved_ties_and_negative_difference(self):
        obs = []
        for clip in range(3):
            for q in (0,91,95):
                obs.append(dict(clip=clip,quality=q,tp=3-int(q==91),pred=6,ref=6))
        with patch.object(score,"REPS",240):
            x,y = score.draw_changes(obs,range(3))
        self.assertEqual(x["change"],x["omitMax"])
        self.assertAlmostEqual(x["low"],-1/6)
        self.assertEqual(y["high"],0)
        self.assertEqual(y["low"],0)
        with self.assertRaises(ValueError):
            score.draw_changes(obs,[0,1,2,2])


if __name__=="__main__":
    unittest.main()

