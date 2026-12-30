"""Small constructed checks on the mechanics only. Never scored as match data."""
from __future__ import annotations

import unittest
import numpy as np

import cold_bridge as bridge
import cold_features as history
import cold_pack as result
import cold_score as report
import transfer_score as transfer


class Time(unittest.TestCase):
    def test_partial_blocks_do_not_cross_periods(self):
        tick=np.r_[np.arange(0,241),np.arange(400,517)]
        half=np.where(tick<400,1,2)
        self.assertEqual(history.layout(tick,half),[(0,120),(120,240),(240,241),(241,358)])
        with self.assertRaises(ValueError):
            history.layout(tick+1,half)
        with self.assertRaises(ValueError):
            history.layout(tick[1:],half[1:])
        with self.assertRaises(ValueError):
            history.layout(tick,half[::-1])

    def test_bins_are_exclusive(self):
        t=np.r_[np.arange(100,184,2),201,203]
        g=np.where(t<200,1,2)
        age=bridge.ages(t,g)
        self.assertEqual(age[-4:].tolist(),[80,82,0,2])
        masks=report.bins(age)
        self.assertEqual([x.sum()for x in masks.values()],[13,10,19,2])
        np.testing.assert_array_equal(sum(masks.values()),np.ones_like(age))
        with self.assertRaises(ValueError):
            report.bins(np.r_[-1,0,2])
        with self.assertRaises(ValueError):
            bridge.ages(t,np.zeros_like(t))

    def test_threshold_transition_keeps_earlier_support(self):
        t=np.arange(0,102,2)
        g=np.ones_like(t)
        a,b=np.zeros((2,2,len(t)),dtype="i1")
        a[0,39]=63
        a[1,40:]=64
        b[0,40:]=62
        for repetitions in (2,3):
            found,v,age,n=bridge.alarms(t,g,a,b,63,62,repetitions)
            self.assertEqual(found,[(40,0)])
            self.assertEqual(v[:,40].tolist(),[62,0])
            self.assertEqual(age[40],80)
            self.assertGreaterEqual(n,2)
        # The final call remains the same despite removing future support.
        b[:,41:]=-1
        self.assertEqual(bridge.alarms(t,g,a,b,63,62,2)[0],[(40,0)])

    def test_only_split_resets_memory_and_no_vote_on_tie(self):
        t=np.arange(0,216,2)
        v=np.zeros((2,len(t)),dtype="i1")
        v[1,:]=64
        g=np.ones_like(t)
        self.assertEqual(bridge.alarms(t,g,v,v,64,64,3)[0],[(2,1)])
        g[t>=120]=2
        self.assertEqual(bridge.alarms(t,g,v,v,64,64,3)[0],[(2,1),(62,1)])
        v[:]=64
        self.assertEqual(bridge.alarms(t,g,v,v,64,64,2)[0],[])
        v[0,3]=-1
        with self.assertRaises(ValueError):
            bridge.alarms(t,g,v,v,64,64,2)

    def test_identifiers_are_scoped_by_match(self):
        def item(*ids):
            return dict(tp=len(ids),hits=ids,ref=3)
        q=result.pairing([item(1),item(1,2)],[item(2),item(1)])
        self.assertEqual(q,dict(same=1,neither=2,gained=2,lost=1,better=1,worse=0))
        with self.assertRaises(ValueError):
            result.pairing([item(1,1)],[item(1)])


class Proxies(unittest.TestCase):
    def test_pitch_mirror_and_thresholds(self):
        what=transfer.class_for
        self.assertEqual(what((33,1),(65,1),1,1,"pass"),"forward")
        self.assertEqual(what((72,67),(40,67),-1,1,"cross"),"forward")
        self.assertEqual(what((33,1),(65,60),1,1,"pass"),"switch")
        self.assertEqual(what((33,1),(65,60),1,1,"kick"),"restart")
        self.assertEqual(what((33,1),(64.99,1),1,1,"pass"),"ordinary")
        self.assertEqual(what((52.5,1),(100,1),1,1,"pass"),"ordinary")
        self.assertEqual(what((33,1),(65,1),1,0,"pass"),"tooShort")
        with self.assertRaises(ValueError):
            what((1,np.nan),(58,1),1,1,"pass")

    def test_half_open_windows_and_one_to_one(self):
        refs=[dict(scene=1,side="H",start=3.,end=5.,kind="forward")]
        events=[(2,3.5,"H",1),(1,5.,"H",2),(1,4.,"A",1)]
        s=transfer.support(events,[(0.,120.)]*2,refs)["scores"]
        self.assertEqual((s["inside"]["tp"],s["extended"]["tp"],s["opposite"]["tp"]),(0,1,1))
        events.extend([(1,4.,"H",1),(1,3.,"H",1)])
        r=transfer.support(events,[(0.,120.)]*2,refs)
        self.assertEqual((r["lag"],r["left"],r["hits"]),([0.],[2.],[0]))
        self.assertEqual(r["scores"]["inside"]["pred"],5)


if __name__=="__main__":
    unittest.main()

