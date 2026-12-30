"""Causality, denominator and height checks for the playback diagnosis."""
import unittest
import numpy as np

import display_state as view
import state_pack as pack
import pitch_status as state
import field_changes as shifts


class DisplayTest(unittest.TestCase):
    def test_neither_stoppages_nor_short_runs_disappear(self):
        status=np.array([1]*6+[0,1,1,1,0]+[1]*7+[-1])
        masks=view.intervals(status)
        self.assertEqual(np.flatnonzero(masks["running"]).tolist(),[0,16,17])
        self.assertEqual(np.flatnonzero(masks["restart"]).tolist(),[7,8,9,11,12,13,14,15])
        self.assertEqual(np.flatnonzero(masks["ending"]).tolist(),list(range(1,6)))
        self.assertEqual(np.flatnonzero(masks["unknown"]).tolist(),[18])
        self.assertEqual(np.flatnonzero(masks["inactive"]).tolist(),[6,10])
        with self.assertRaises(ValueError):
            view.intervals(np.array([0,1,2]))

    def test_height_and_possession_are_only_available_during_play(self):
        z=np.array([0.,.5,.51,2.,2.01,3.,np.nan])
        status=np.array([1,1,1,1,1,0,-1])
        owner=np.array([1,2,2,1,2,1,-1])
        groups=view.heights(status,z)
        self.assertEqual([int(v.sum())for v in groups.values()],[2,2,1,1,1])
        rows=state.summarize(np.stack([status,owner,z],axis=1))
        self.assertEqual([rows[k]for k in ("home","away","high","unknown","inactive")],[2,3,1,1,1])
        status[1]=-1
        with self.assertRaises(ValueError):
            state.summarize(np.stack([status,owner,z],axis=1))

    def test_status_transition_direction_matches_frame_number(self):
        data=dict(items=[dict(frame=400+i,kind="ball")for i in range(1,6)])
        status=np.array([0,0,1,1,0,-1])
        meta=dict(source="dfl",clocks=[dict(first=400)])
        t=view.switches(data,meta,1,status)
        self.assertEqual(t["ball"],dict.fromkeys(view.GAPS,1))
        self.assertEqual(t["person"],dict.fromkeys(view.GAPS,0))

    def test_near_field_crossings_precede_missing_values(self):
        x=np.zeros((20,3,2))
        x[:5,0,0]=11
        x[:6,1,0]=-12
        x[8,1:]=np.nan
        around=shifts.flags(x)[-1]
        self.assertEqual([view.why(x,around,7,j)for j in range(3)],["around","boundary","missing"])
        self.assertEqual(view.why(x,around,15,2),"other")

    def test_missing_team_or_missing_candidate_is_not_compared(self):
        teams=np.array([0,1,2,1])
        owns=np.array([1,1,1,-1,2])
        x=view.nearby(np.array([1,2,1,3,0]),np.array([1,3,0,3,2]),teams,owns,np.ones(5,bool))
        z=pack.location([x])
        self.assertEqual([z[k]for k in ("tp","pred","ref","other","original","correct","assigned","sameTeam")],
             [2,4,4,1,3,2,3,3])
        self.assertEqual(z["originalTeam"],.6666667)
        self.assertEqual(z["shownTeam"],1.)


if __name__=="__main__":
    unittest.main()

