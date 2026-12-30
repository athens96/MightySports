"""Small independent fixtures. These never appear in the counts for real matches."""
from __future__ import annotations

import unittest
import numpy as np

import endpoint_labels as label
import endpoint_score as score
import endpoint_pack as pack
import range_score as grid
import metrica12 as metrica
import transfer_score as xfer
import transfer_signals as signals
import transfer_echo as echo


def event(a,b,who=1,to=2,scene=1):
    return {"track":who,"other":to,"scene":scene,"side":"H","from":a,"t":b,"known":b+.1}


class Inputs(unittest.TestCase):
    def test_same_team_incompatible_with_failure(self):
        for case,wanted in [
                ((True,"home_5","home_2"),"include"),
                ((True,"home_5","away_7"),"opponent"),
                ((False,"home_5","home_2"),"failedSame"),
                ((True,"home_5",None),"unknown"),
                ((True,"home_5","out_top"),"out")]:
            self.assertEqual(label.category(*case),wanted)
        with self.assertRaises(ValueError):
            label.observation(dict(players=[dict(side="H"),dict(side="A")]),1,2,1,0,1,1)

    def test_frame_to_utc_across_break(self):
        meta={"clocks":[dict(first=10,last=110,utc=90),dict(first=200,last=400,utc=200.1)]}
        self.assertEqual(label.absolute(meta,2,225,"00:01.00"),111.1)
        with self.assertRaisesRegex(ValueError,"frame"):
            label.absolute(meta,2,225,"00:01.04")
        with self.assertRaisesRegex(ValueError,"outside"):
            label.absolute(meta,2,199,"00:00.00")

    def test_two_file_agreement_missing_ball_and_column_spaces(self):
        self.assertEqual(metrica.identifier("Player 26"),26)
        with self.assertRaises(ValueError):
            metrica.identifier("Player 26 old")
        sample=[np.array([1,1,2,2]),np.arange(4)/25,np.full((4,2,2),np.nan),[dict(key="p")],[]]
        sample[2][:,0,0]=[5,5,99,99]
        other=sample.copy()
        other[3]=[dict(key="q")]
        other[2]=105-sample[2]
        _,_,data,d=metrica.align(sample,other)
        self.assertEqual(d["ballObserved"],0)
        self.assertEqual(d["directions"],[1,-1])
        self.assertTrue(np.isnan(data[:,0]).all())
        other[2][1,1]=[3,7]
        with self.assertRaisesRegex(ValueError,"ball"):
            metrica.align(sample,other)


class PassComparison(unittest.TestCase):
    def test_not_all_similar_actors_are_pass_pairs(self):
        refs=[event(0,1),event(3,4,2,3)]
        items=[event(.5,1.6),event(.4,1.2),event(.1,1.9),event(.9,1.2),
               event(.1,1.1,1,4),event(0,1.1,3,2),event(0,1,scene=2),event(3.4,4,2,3)]
        pairs=score.pair(items,refs,times=score.ENDS)
        self.assertEqual(pairs,[(1,0),(7,1)])
        expected={k:1 for k in score.PARTITION}
        expected["both"]=2
        self.assertEqual(score.partition(items,refs,pairs),expected)
        counts=score.sequences(refs,pairs)
        self.assertEqual((counts["both"],counts["ordered"],counts["chain"]),(1,1,0))

    def test_no_reordered_overlapping_or_zero_time_chains(self):
        p=event(3,4)
        self.assertEqual(score.sequences([p,event(8,9,2,3)],[(0,0),(1,1)])["chain"],1)
        for q in (event(8.1,9,2,3),event(3.9,5,2,3),event(7,7,2,3),event(4,5,2,3,2)):
            self.assertEqual(score.sequences([p,q],[])["ref"],0)
        self.assertEqual(score.sequences([p,event(4,5,2,3)],[(0,1),(1,0)])["ordered"],0)

    def test_pairing_by_match_and_reference_identity(self):
        base=pack.hitset([dict(hits=[8]),dict(hits=[8])])
        after=pack.hitset([dict(hits=[8,9]),dict(hits=[])])
        self.assertEqual(pack.checks(5,after,base),dict(same=1,gained=1,lost=1,neither=2))
        with self.assertRaisesRegex(ValueError,"duplicate"):
            pack.hitset([dict(hits=[1,1])])

    def test_review_uses_separate_sampling_halves_and_inclusive_tolerance(self):
        t=np.array([0.,.6,.7,1.0])
        scene=np.array([1,1,2,2])
        x=np.array([[[0.,0.],[1.,0.]],[[0,0],[.85,0]],[[0.,0.],[0.,0.]],[[0.,0.],[0.,0.]]])
        view=grid.gather(t,scene,x,[event(0,.6),event(0,.6,scene=2)],"from","track")
        mask=np.array([0,1,1,1])
        marks=grid.levels(view,mask,mask,.85)
        self.assertTrue(marks[:,0].all())
        self.assertFalse(marks[:,1].any())
        with self.assertRaisesRegex(ValueError,"inconsistent"):
            grid.levels(view,mask,mask,.55)


class External(unittest.TestCase):
    def test_direction_and_switch_exclusion(self):
        self.assertEqual(xfer.class_for([30,10],[62,11],1,.6,"pass"),"forward")
        self.assertEqual(xfer.class_for([75,56],[43,58],-1,.6,"pass"),"forward")
        self.assertEqual(xfer.class_for([30,10],[90,60],1,.6,"pass"),"switch")
        self.assertEqual(xfer.class_for([53,10],[90,10],1,.6,"pass"),"ordinary")
        self.assertEqual(xfer.class_for([30,10],[62,10],1,.6,"throw_in"),"restart")
        self.assertEqual(xfer.class_for([30,10],[62,11],1,0,"pass"),"tooShort")

    def test_onset_boundary_and_true_timestamp(self):
        refs=[dict(scene=1,side="H",start=2.16,end=4.04,kind="forward")]
        calls=[[1,t,"H",64]for t in (2.12,4.04)]
        result=xfer.support(calls,[(0,100)],refs)
        self.assertEqual(result["scores"]["inside"]["tp"],0)
        self.assertEqual(result["scores"]["extended"]["tp"],1)
        self.assertEqual(result["scores"]["release"]["tp"],1)
        q=xfer.support(calls+[[1,2.16,"H",64],[1,2.4,"H",64]],[(0,100)],refs)
        self.assertEqual(q["lag"],[0.])
        self.assertEqual(q["scores"]["inside"]["pred"],4)

    def test_clips_do_not_share_timing_or_team(self):
        def arm(r):
            return {"a":{"counter":{"events":r}}}
        series={"one":arm([[1,.2,"H",60],[1,.6,"H",62],[2,.4,"A",62]]),
                "zero":arm([[1,.4,"H",61],[2,.2,"H",64]])}
        out=xfer.clip_slots(series,np.array([0,1]),[7,9],"a","counter")
        self.assertEqual(out["shape"].tolist(),[4,10000])
        self.assertEqual(out["opponent"].tolist(),[10000,4])
        self.assertEqual(out["flag"].tolist(),[2,10000])
        self.assertEqual(out["reverse"].tolist(),[2,2])
        with self.assertRaises(ValueError):
            xfer.clip_slots(series,np.array([1,1]),[6,9],"a","counter")

    def test_one_signal_each_half_despite_a_short_clip_and_identical_state(self):
        clock=np.array([0,2,4,6,8])
        episodes=np.array([1,1,1,2,2])
        real=np.array([0,.2,.4,0,.2])
        votes=np.array([[44]*5,[42]*5])
        i,w=signals.a.alerts(clock,episodes,votes,40)
        q,_=signals.verify(i,w,episodes,clock,real,echo.f.SIDES,votes,40)
        self.assertEqual(q,[[1,.2,"H",44],[2,.2,"H",44]])


if __name__=="__main__":
    unittest.main()

