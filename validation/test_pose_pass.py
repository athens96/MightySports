"""Adversarial clocks and known geometry, using no event data for predictions."""
from __future__ import annotations

import unittest
import numpy as np

import pose_alignment as align
import pose_pass as p
import pose_review as story
import pose_score as score
import pose_stream as stream


def bones():
    row=np.zeros(p.pose.SHAPE)
    for name,xyz in {"lShoulder":(0,.2,1.6),"rShoulder":(0,-.2,1.6),
             "lHip":(0,.15,1.),"rHip":(0,-.15,1.),"lEar":(0,.09,1.7),
             "rEar":(0,-.09,1.7),"nose":(.11,0,1.7)}.items():
        row[p.SLOT[name],:3]=xyz
    return row


def row(t,actor=1,half=1,empty=False):
    return [half,t/10,actor,"H",[]if empty else [[2,"space",20,8],[3,"blocked",9,-4]]]


def event(begin,stop,actor=1,half=1,other=2,outcome="successful"):
    return dict(scene=half,track=actor,side="H",start=begin/10,other=other,outcome=outcome,**{"from":stop/10})


class Orientation(unittest.TestCase):
    def test_direction_from_left_and_right(self):
        data=bones()
        for k in p.BONES:
            self.assertEqual(p.extract(data,k),(1,0))
        data[p.SLOT["lShoulder"],3]=25.01
        self.assertIsNone(p.extract(data,"shoulder"))
        self.assertEqual(p.extract(data,"hip"),(1,0))
        data[p.SLOT["rHip"],3]=np.nan
        self.assertIsNone(p.extract(data,"hip"))
        self.assertIsNone(p.extract(np.zeros(p.pose.SHAPE),"head"))
        self.assertEqual(p.degrees((1,0),p.orient(0,-1)),180)
        self.assertEqual(p.degrees((1,0),p.orient(90,1)),90)
        self.assertAlmostEqual(p.degrees((1,0),p.orient(359,1)),1)
        self.assertIsNone(p.unit((0,0)))

    def test_reject_unstable_or_old_vectors(self):
        a,b=(1,0),(-1,0)
        self.assertEqual(p.smooth([a,None,None,a,a]),a)
        self.assertIsNone(p.smooth([a,a,a,a,None]))
        self.assertIsNone(p.smooth([a,b,b,a,b]))
        self.assertIsNone(p.smooth([None,a,None,None,a]))

    def test_odd_clock_never_reads_after_the_event(self):
        data=np.array([bones() for _ in range(10)])
        data[8:]=np.nan
        # Frame 3 at 10Hz corresponds to 7.5 at 25Hz. The newest legal pose is at 7.
        labels=dict(period=np.ones(10,int),detection=np.ones((10,1),int),ix=np.arange(10)[:,None])
        self.assertEqual(p.instant(labels,data,1,3,0)["shoulder"],(1,0))
        labels["detection"][7,0]=0
        self.assertIsNone(p.instant(labels,data,1,3,0)["shoulder"])
        labels["detection"][7,0]=1
        labels["period"][:6]=2
        self.assertIsNone(p.instant(labels,data,1,3,0)["shoulder"])
        self.assertIsNone(p.instant(labels,data,1,-1,0)["shoulder"])

    def test_coincident_times_require_period(self):
        positions=dict(period=np.r_[np.ones(5,int),np.full(6,2)])
        result=align.join(positions,np.arange(5),np.array([1,1,1,2,2]))
        self.assertEqual([x.tolist()for x in result],[[0,4],[0,10]])
        self.assertEqual(story.bearing((0,1),1),270)
        self.assertEqual(story.bearing((0,1),-1),90)
        self.assertEqual(story.point((52.5,34),-1),[0,68])
        self.assertEqual(p.cutoff(dict(begin=3,stop=3),"exit"),1)

    def test_candidate_input_and_status(self):
        candidates=[(10,(-1,0),3,"space"),(18,(1,0),2,"blocked"),(10,(0,1),4,"closing")]
        v=p.choices(candidates,dict(shoulder=(1,0),back=(-1,0)))
        self.assertEqual(v["near"],[3,4,2])
        self.assertEqual(v["body"],[2,4,3])
        self.assertEqual(v["reverse"],[3,4,2])
        self.assertEqual(p.ranks(v,5)["near"],0)
        self.assertIsNone(p.ranks(v,4)["hip"])
        self.assertEqual(v["angle"][0],2)
        given=p.choices(candidates,{},True)
        self.assertEqual(given["guard"],[3,2,4])
        self.assertEqual(given["safe"],[3,4,2])
        self.assertIsNone(given["body"])
        self.assertEqual(p.choices(candidates,dict(shoulder=(1,0)),True)["gated"],[3,4,2])

    def test_top_three_missing_predictions_are_not_hits(self):
        ranks=[dict(old=q,new=v)for q,v in ((1,3),(4,1),(None,0),(3,None),(0,4))]
        self.assertEqual(score.pair(ranks,"new","old",3),[1,1,1,2])
        self.assertEqual(score.pair(ranks,"new","old",1),[0,1,1,3])
        self.assertEqual(story.kind(True,False),"lost")
        self.assertFalse(score.eligible(dict(shoulder=True,n=3),"four"))


class Emissions(unittest.TestCase):
    def test_endpoints_and_clock(self):
        refs=stream.Possessions([event(20,31)])
        emitted=list(stream.proposals([row(t)for t in (19,20,21,29,30,31,32)],10))
        self.assertEqual([refs.candidates(q)[2]for q in emitted],
                         ["outside","early","successful","successful","late","late","outside"])
        with self.assertRaises(ValueError):
            stream.tick(.11)
        with self.assertRaises(ValueError):
            list(stream.proposals([row(20),row(20)],10))

    def test_throttle_gap_and_half(self):
        seq=[row(i,empty=i==4)for i in range(15)]+[row(15,half=2)]
        full=list(stream.proposals(seq,10))
        self.assertEqual(full[:4],list(stream.proposals(seq[:4],10)))
        self.assertEqual([q["stamp"]for q in full if "once"in q["emit"]],[0,10,15])
        self.assertEqual([q["stamp"]for q in full if "steady"in q["emit"]],[9])
        self.assertFalse(full[4]["change"])
        self.assertFalse(full[-1]["change"])
        short=list(stream.proposals([row(i)for i in (0,2,4,8,10,12)],5))
        self.assertEqual([q["stamp"]for q in short if "steady"in q["emit"]],[4])
        self.assertFalse(short[3]["change"])

    def test_nested_intervals_respect_earliest_release(self):
        tags=[event(3,18),event(5,15,outcome="offside"),event(5,12,half=2),event(5,11,actor=3)]
        e,=stream.proposals([row(9)],10)
        self.assertEqual(stream.Possessions(tags).candidates(e),(1,6,"offside",2))
        self.assertEqual(stream.Possessions(tags[2:]).candidates(e),(None,None,"outside",0))

    def test_multiple_hits_of_one_pass(self):
        rows=[row(i) for i in range(10)]
        labels=[event(0,10),event(18,20,other=6)]
        data=stream.trials(list(stream.proposals(rows,10)),labels,10,False,20,10)
        counts=data["policies"]["always"]
        self.assertEqual((counts["n"],counts["linked"],counts["covered"],counts["distinct"]),(10,1,9,1))
        self.assertEqual(counts["methods"]["app"]["lead"],[0]*8+[1])
        self.assertEqual(counts["methods"]["near"]["best"],0)
        self.assertEqual((counts["methods"]["app"]["one"],data["successful"]),(9,2))
        self.assertEqual(data["policies"]["steady"]["methods"]["near"]["any"],1)


if __name__=="__main__":
    unittest.main()

