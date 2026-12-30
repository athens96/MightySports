import unittest
import numpy as np
from watch_status import score, combine

class PlayStatus(unittest.TestCase):
    def setUp(self):
        self.ticks=np.array([0,.12,.2,.32,.4,.52])
        self.status=np.array([1,1,0,0,1,-1])
        self.data=dict(summary=dict(frames=6,cues=3),pauses=[
               dict(start=2,end=5,kind="outside",t=.2)],rows=[
               dict(t=.12,observed=0,phase="공 탈취"),
               dict(t=.2,observed=.12,phase="원투패스"),
               dict(t=.32,observed=.2,phase="프리킥 준비",signature="wall")])

    def test_count_scene_time_display_time_and_set_plays_separately(self):
        c=score(self.data,self.ticks,self.status)
        self.assertEqual(c["samples"],6)
        self.assertEqual(c["held"],3)
        self.assertEqual(c["held_active"],1)
        self.assertEqual(c["cues_inactive"],1)
        self.assertEqual(c["open_inactive"],0)
        self.assertEqual(c["shown_inactive"],2)
        self.assertEqual(c["set_inactive"],1)

    def test_clock_drift_and_invalid_pause_intervals_raise(self):
        for bad in [dict(start=2,end=7,t=.2),dict(start=2,end=4,t=.19),dict(start=2,end=1,t=.2)]:
            with self.assertRaises(ValueError):
                score({**self.data,"pauses":[{**bad,"kind":"outside"}]},self.ticks,self.status)
        with self.assertRaises(ValueError):
            score({**self.data,"pauses":self.data["pauses"]*2},self.ticks,self.status)
        with self.assertRaises(ValueError):
            score(self.data,self.ticks[:-1],self.status[:-1])
        with self.assertRaises(ValueError):
            score(self.data,self.ticks,np.array([1,1,1,2,1,0]))

    def test_provider_halves_must_match_each_frame(self):
        half=np.array([1,1,1,2,2,2])
        self.assertEqual(combine(half,([1,1,0],[0,1,-1])).tolist(),self.status.tolist())
        with self.assertRaises(ValueError):
            combine(half,([1],[1]))
        with self.assertRaises(ValueError):
            combine(half-1,([1],[1]))
