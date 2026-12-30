"""Local regression and small counterexample tests for recorded tactics across two sources."""
from itertools import permutations
from math import dist
import unittest
from unittest.mock import patch

import numpy as np

import graph_clock as chron
import graph_match as paired
import graph_geometry as geo
import graph_checks as checks
import graph_numbers as stats
import graph_extra as periods
import graph_tables as tables
import axis_pack as axes
import axis_checks as axis
import facing
import shirt_sides as shirts


class ClockAndPairing(unittest.TestCase):
    def test_time_and_duplicate_states(self):
        x=np.zeros((8,23,5))
        x[0,22,:2]=np.nan
        x[1,22,:2]=np.nan
        x[3,2,0]=1
        x[5,5,4]=10
        x[7,4,1]=np.nan
        t,indices,n,bad,xy=chron.unique(np.repeat([.02,.06,.10,.14],2),x)
        self.assertEqual(indices.tolist(),[0,2,4,6])
        self.assertEqual(n.tolist(),[2,2,2,2])
        self.assertEqual(xy.tolist(),[False,True,False,True])
        self.assertEqual(bad.tolist(),[False,True,True,True])
        self.assertEqual(chron.nearest(t,.04),0)
        self.assertEqual(chron.nearest(t,.16),3)
        self.assertIsNone(chron.nearest(t,.160001))
        self.assertEqual(t[~bad].tolist(),[20000])

    def test_period_stamp(self):
        for s,p in (("0:12",1),("45:12",2),("90:12",3),("105:12",4)):
            self.assertEqual(tables.stamp(s,p),12)
        for s,p in (("0:60",1),("44:01",2),("00:05",5)):
            with self.assertRaises(ValueError):tables.stamp(s,p)

    def test_bidirectional_uniqueness(self):
        item=paired.Event
        left=[item("m",1,1500,None),item("r",1,1800,1),item("s",1,1900,1),
             item("t",1,5200,0),item("ok",2,1800,1)]
        right=[item("a",1,1000,1),item("x",1,6000,0),item("y",1,7000,0),item("b",2,3800,1)]
        result,pairs=paired.link(left,right,paired.Test())
        self.assertEqual(result["ambiguous"],3)
        self.assertEqual(result["excluded"],1)
        self.assertEqual(result["multiple"],3)
        self.assertEqual(pairs,[("ok","b",-2000,1,1)])
        self.assertEqual(paired.link(left,right,paired.Test(offset=15000))[0]["unanswered"],4)

    def test_goal_and_penalty_are_not_additive(self):
        shot=dict(type=dict(name="Shot"),shot=dict(type=dict(name="Penalty")))
        self.assertEqual(list(paired.event_kinds(shot)),["shot","penalty"])
        self.assertEqual(list(paired.event_kinds(dict(shot,shot=dict(type=dict(name="Free Kick"))))),["shot","free_kick"])

    def test_extra_time_end_boundary(self):
        stops=[dict(period=i,eventTime=i*100,gameEventType="END")for i in range(1,5)]
        game=dict(game=21,candidates=[dict(period=4,time=400,kind="shot",frames=1),
             dict(period=4,time=401,kind="penalty",event=7,frames=0),dict(period=4,time=401,kind="shot",event=7,frames=0)])
        with patch.object(tables,"csv",return_value=stops):
            live,late=periods.separate(None,game)
            self.assertEqual(len(live["candidates"]),1)
            self.assertEqual(len(late),2)
            with self.assertRaises(ValueError):
                periods.separate(None,dict(game,candidates=[dict(period=4,time=401,kind="shot",event=2,frames=0)]))


class CoordinateMatching(unittest.TestCase):
    def test_cardinality_before_distance_against_exhaustive_assignment(self):
        rng=np.random.default_rng(6605)
        for n in range(1,6):
            for _ in range(20):
                x=rng.uniform(0,5,(n,2));y=rng.uniform(0,5,(n,2))
                a,b=rng.integers(0,2,(2,n))
                def value(perm):
                    valid=[dist(x[i],y[j])for i,j in enumerate(perm)if a[i]==b[j]and dist(x[i],y[j])<=2]
                    return -len(valid),sum(valid)
                count,cost=min(value(p)for p in permutations(range(n)))
                got=geo.assignment(x,y,a,b)
                self.assertEqual(len(got),-count)
                self.assertAlmostEqual(sum(got),cost)
        self.assertEqual(geo.assignment([],[(0,0)],[],[False]),[])
        self.assertEqual(geo.assignment([(0,0)],[(2,0)],[True],[True]),[2.])
        self.assertEqual(len(geo.assignment([(0,0),(1,0)],[(1,0)],[1,1],[1])),1)

    def test_ball_missing_and_ambiguous(self):
        points=np.full((23,2),np.nan)
        points[0]=[12,12];points[11]=[12.2,12.]
        self.assertEqual(geo.selected(points,0,[12,12],"strict")[0],"ball")
        points[-1]=points[0]
        self.assertEqual(geo.selected(points,0,[12,12],"strict")[0],"ambiguous")
        self.assertEqual(geo.selected(points,0,[12,12],"team")[1]["owner"],1)
        points[0]=[9,12]
        self.assertEqual(geo.selected(points,0,[8,12],"strict")[0],"other")
        self.assertEqual(geo.selected(points,0,[8,12],"recorded")[0],"ready")

    def test_no_answers_not_negative_decisions(self):
        q=stats.score([(None,"wait"),("met",None),("wait","adjust")])
        self.assertEqual([q[k]for k in ("both","refOnly","otherOnly","neither")],[0,1,1,1])
        self.assertIsNone(q["agreement"])
        self.assertIsNone(q["negativeF1"])
        a=stats.score([("met","met"),("met","adjust"),("adjust","adjust")])
        self.assertEqual(a["same"],2)
        self.assertAlmostEqual(a["positiveF1"],2/3,6)

    def test_common_observations_keep_zero(self):
        q=[dict(points={"0":0.,"1":None}),dict(points={"0":0.,"1":2.})]
        self.assertEqual(stats.choose(q,"joint",lambda r:r["points"]),q[1:])
        self.assertEqual(stats.continuous([None,0.,2.,5.,5.01])["two"],2)
        self.assertIsNone(stats.continuous([])["median"])


class ActorConventions(unittest.TestCase):
    def test_rotate_once_and_count_opposite_event_just_once(self):
        p=dict(location=[10,60],actor=True,teammate=True)
        v=dict(freeze_frame=[p])
        base=dict(type=dict(name="Foul Won"),id="won",team=dict(id=1),related_events=["against"],location=[110,20])
        side=dict(type=dict(name="Foul Committed"),id="against",team=dict(id=2),location=[10,60])
        stats0=checks.pressure_actor(base,{"won":v},{"against":side})
        self.assertEqual([stats0[k] for k in ("near","turned","related","close","matched")],[0,1,1,1,1])
        self.assertEqual(v,checks.flip(checks.flip(v)))
        self.assertEqual(axis.pile(v,turn=True),axis.pile(checks.flip(v)))
        self.assertEqual(axis.pile(v),axis.pile(dict(freeze_frame=[dict(p,teammate=False)])))
        self.assertNotEqual(axis.pile(v),axis.pile(dict(freeze_frame=[p,p])))

    def test_fit_only_qualified_groups(self):
        rows={"a":dict(actor=100,raw2=70,turn2=80),"b":dict(actor=99,raw2=1,turn2=95),
              "c":dict(actor=100,raw2=41,turn2=50)}
        self.assertEqual(axes.decide(rows),["a"])
        self.assertEqual(axis.roles(dict(team={"id":2})),"unknown")
        self.assertEqual(axis.roles(dict(team={"id":2},possession_team={"id":1})),"other")

    def test_unseen_players_and_unstable_views(self):
        events=[dict(id="a",type={"name":"Duel"},team={"id":1},period=1,location=[9,9]),
                dict(id="b",type={"name":"Duel"},team={"id":1},period=5,location=[9,9])]
        snaps=[dict(event_uuid="a",freeze_frame=[dict(actor=True),dict(actor=True)]),
               dict(event_uuid="b",freeze_frame=[]),dict(event_uuid="orphan",freeze_frame=[])]
        q=axis.evaluate(events,snaps)
        self.assertEqual([q["linked"],q["unmatched"]],[2,1])
        r=q["groups"][0]
        self.assertEqual([r["events"],r["actor"],r["ambiguous"]],[1,0,1])


class AttackingDirection(unittest.TestCase):
    def test_reject_short_intervals_ignore_future_and_ball(self):
        t=50000*np.arange(60)
        p=np.zeros((60,23,2))
        p[:20,:11,0]=8
        p[20:,:11,0]=-5
        p[:,22,0]=50
        self.assertEqual(facing.early(t,p[:,:22],0),-1)
        self.assertEqual(facing.early(t,p[:,:22],1),1)
        data=[dict(period=1,id="x",time=.93,event=1,team=1)]
        q,d=facing.assess(data,{"x":(t,p)})
        self.assertEqual(q["locked"],0)
        self.assertFalse(any(d["x"].values()))
        p[:,7:11,:]=np.nan
        self.assertEqual(facing.early(t,p[:,:22],0),0)

    def test_no_times_after_the_event_and_no_cross_period_votes(self):
        def row(key,period,start,at,sign,src):
            return dict(key=key,period=period,end=start+1,at=at,sign=sign,src=src)
        samples=[row("b",1,20,23,-1,5),row("a",1,20,21,1,5),row("early",1,18,18.5,0,1),row("c",2,30,32,1,7)]
        counts,choices=facing.bearing(samples)
        self.assertEqual(counts["events"],3)
        self.assertEqual(counts["repeated"],1)
        self.assertFalse(choices["early"]["first"])
        self.assertTrue(choices["a"]["first"])
        self.assertFalse(choices["a"]["individual"])
        self.assertFalse(choices["c"]["first"])

    def test_transforms_conserve_distances(self):
        rng=np.random.default_rng(77)
        z=rng.uniform(0,50,(23,2))
        before=z.copy()
        for k in facing.TREATMENTS:
            out=facing.apply(z,k,True)
            self.assertTrue(np.allclose(np.linalg.norm(z-z[-1],axis=1),np.linalg.norm(out-out[-1],axis=1)))
            self.assertTrue(np.allclose(z,facing.apply(out,k,True)))
        self.assertTrue(np.allclose(before,z))

    def test_swap_never_supplies_an_unknown_number(self):
        xy=np.full((23,2),np.nan)
        xy[0]=xy[22]=[15.,30.]
        xy[11]=[20.,30.]
        slots=np.full(23,np.nan)
        slots[[0,11]]=[5,7]
        rosters=[({101:5},{5},{5}),({117:7},{7},{7})]
        a,b=shirts.places(xy,slots,0,rosters,101,0)
        self.assertEqual(a,0)
        self.assertEqual([b["listed"],b["ownNear"],b["closestNumber"]],[2,1,1])
        c,q=shirts.places(xy,slots,0,rosters,101,1)
        self.assertIsNone(c)
        self.assertEqual([q["listed"],q["closestTeam"]],[0,0])


if __name__=="__main__":unittest.main()
