"""No archives required. The supplied arrays exercise known boundary and censoring cases."""
import unittest

import numpy as np

import block_inputs as read
import block_learning as experiment
import block_live as live
import block_metrics as metrics


class Clocks(unittest.TestCase):
    def test_other_half_may_not_supply_truth(self):
        ticks=np.array([10,11,13,14,15])
        epoch=np.array([1,1,2,2,2])
        records=[dict(start=10,end=14,scene=1,index=0,phase="create",kind="mid",owner="H"),
                 dict(start=14,end=16,scene=2,index=1,phase="transition",kind="counter",owner="A")]
        y,ids,issues=read.clocks({},ticks,epoch,records)
        self.assertEqual(ids.tolist(),[0,0,-1,1,1])
        self.assertEqual(y.tolist(),[[-1,-1,-1,0,0],[2,2,-1,-1,-1]])
        self.assertEqual((issues[0]["missing"],issues[0]["wrong"]),(1,1))

    def test_releases_require_same_side_and_period(self):
        t=np.array([12,13,14,15])
        periods=np.array([1,1,1,2])
        y=np.array([[-1,-1,2,-1],[1,-1,-1,3]])
        meta=dict(sides={"9":"H","8":"A"},key="alpha")
        def passes():
            return [dict(event_id=i, match_id="alpha", event_type="player_possession",end_type="pass",
                         team_id="9",frame_end=str(i),period="1")for i in t]
        pop,mask=read.pass_index(passes(),meta,t,periods,y)
        self.assertEqual(pop,dict(total=4,time=1,other=1,inactive=1,used=1))
        self.assertEqual(mask.tolist(),[True,False,False,False])
        with self.assertRaises(ValueError):
            read.pass_index(passes()+passes(),meta,t,periods,y)

    def test_hold_filter_restarts_at_half_time(self):
        raw=np.array([[False,True,True,True,False]])
        h=np.array([1,1,2,2,2])
        self.assertEqual(live.timing(raw,h,"hold").tolist(),[[False,False,False,True,False]])

    def test_shift_control_never_crosses_halves(self):
        half=np.r_[np.ones(100),np.ones(90)*2]
        v=np.zeros((2,190),bool)
        v[0,[70,170]]=True
        q=live.timing(v,half,"offset")
        self.assertEqual(np.flatnonzero(q[0]).tolist(),[30,140])

    def test_no_integer_second_remains_in_population(self):
        phase=[dict(index=0,kind="low",scene=1,side="A",start=15,end=19),
               dict(index=1,kind="low",scene=1,side="A",start=19,end=35)]
        y=np.array([[False,False,False],[False,True,True]])
        t=np.array([10,20,30])
        cases=live.transitions(phase,"low",t,np.array([-1,1,1]),y,np.array([True,True,True]))
        self.assertEqual([r["samples"] for r in cases],[0,2])
        self.assertEqual(live.reaches(cases,t,y),[1])

    def test_interval_slices_never_use_original_reference_end_as_a_sample(self):
        t=np.arange(1,906)*10
        h=np.where(t<=4510,1,2)
        splits=live.spans(h,t)
        self.assertEqual([s["count"]for s in splits],[300,151,300,154])
        self.assertEqual([s["elapsed"]for s in splits],[0,300,0,300])


class Visibility(unittest.TestCase):
    def test_field_eligibility_and_location_partition(self):
        a=np.repeat(np.column_stack((np.arange(5,45,5),[20]*8))[None].astype(float),4,axis=0)
        a[2,5]=np.nan
        b=np.array([[30,22],[70,3],[20,5],[np.nan,np.nan]])
        x,n,visible=read.compute(b,a)
        self.assertEqual(n.tolist(),[8,8,7,8])
        self.assertEqual(visible.tolist(),[True,True,True,False])
        self.assertEqual(x[:,2].tolist(),[8,8,0,0])
        self.assertEqual(x[0,read.KEYS["centre"]],22.5)
        self.assertEqual(x[0,read.KEYS["behind"]],6)
        self.assertEqual(metrics.geometry(x[:2])["ballZone"].tolist(),[1,3])
        with self.assertRaises(ValueError):
            metrics.geometry(x)

    def test_orientation_matches_side_and_halftime(self):
        meta=dict(directions=[1,-1],players=[dict(side="H",keeper=False)]*8+[dict(side="H",keeper=True)])
        pose=np.full((2,10,2),[19.,20.])
        pose[:,9]=[103,10]
        x,n,_=read.orient(meta,pose,np.array([1,2]),"H")
        self.assertEqual(n.tolist(),[8,8])
        self.assertEqual(x[:,read.KEYS["first"]].tolist(),[19,86])
        self.assertEqual(x[:,read.KEYS["width"]].tolist(),[0,0])

    def test_depth_and_count_equality_boundaries(self):
        x=np.zeros((4,len(read.FIELDS)),dtype=float)
        x[:,read.KEYS["players"]]=9
        x[:,read.KEYS["centre"]]=[34.99,35,60,70]
        x[:,read.KEYS["length"]]=[32,32.001,32,32]
        x[:,read.KEYS["behind"]]=[6,8,5,9]
        cells=metrics.geometry(x)
        self.assertEqual(cells["position"].tolist(),[1,2,2,3])
        self.assertEqual(cells["tight"].tolist(),[1,0,0,3])

    def test_partial_coverage_does_not_duplicate_negatives(self):
        y=np.array([0,1,1,2,2])
        v=np.array([1,1,2,0,2])
        p=metrics.performance([3,4,6,3],metrics.matrix(y,v))
        self.assertEqual(p["results"]["low"]["comparable"]["recall"],.5)
        self.assertEqual(p["results"]["low"]["all"]["recall"],.25)
        self.assertIsNone(p["results"]["high"]["all"]["precision"])
        self.assertEqual(p["held"],11)

    def test_tied_votes_do_not_favor_a_block(self):
        m=np.zeros((2,3,5),dtype="u1")
        m[:,0,1:3]=32
        m[0,2,4]=64
        m[1,2,0]=64
        choice,visible=live.winner(m)
        self.assertEqual(choice.tolist(),[[0,-1,3],[0,-1,-1]])
        self.assertEqual(visible.tolist(),[True,False,True])

    def test_ball_features_do_not_contain_actor_count_or_assignment(self):
        x=np.arange(2*3*16).reshape(2,3,16)
        given=dict(shape=x,ready=np.ones((2,3),bool))
        fields,_=experiment.design(given,"ball")
        self.assertEqual(fields.shape,(2,3,2))
        self.assertEqual(read.FIELDS[:2],("ball","edge"))
        before=fields.copy()
        x[:,:,2:]=-100
        np.testing.assert_array_equal(before,experiment.design(given,"ball")[0])

    def test_missing_team_profiles_not_zero(self):
        paired=metrics.score([(1,.3,.2),(1,.5,None),(2,.1,.6),(2,.1,.9),(3,.2,.2),(3,.8,.2)])
        self.assertEqual((paired["order"]["missing"],paired["order"]["officialTie"],paired["order"]["tie"]),(1,1,1))
        self.assertEqual(paired["n"],5)
        self.assertEqual(paired["order"]["score"],.5)


if __name__=="__main__":
    unittest.main()

