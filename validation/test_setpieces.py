"""Small counterexamples. The report uses only the real games, never these test fixtures."""
from __future__ import annotations
import unittest
from unittest.mock import patch
import numpy as np

import corner_events as events
import corner_score as scoring
import corner_tables as tables
import wall
import wall_pack as pack
import wall_status as status
import wall_stream as replay


def make(t,kind="Pass",period=1,side=1,name=None):
    e=dict(timestamp="00:00:"+t,type={"name":kind},team={"id":side},period=period,id="x",location=[120,0])
    if name:e[kind.lower()]={"type":{"name":name}}
    return e


class Corner(unittest.TestCase):
    def test_location_limits(self):
        self.assertEqual(events.location([120,0],False),[0,68])
        self.assertEqual(events.location([120.5,80]),[105.4375,68])
        self.assertFalse(events.in_area([105.4375,34]))
        self.assertTrue(events.in_area([88.5,34]))
        with self.assertRaises(ValueError):events.location([121,0])

    def test_no_credit_across_restarts(self):
        original=make("01",name="Corner")
        for stop in [make("02",name="Corner"),make("02",name="Throw-in"),make("04","Half End"),make("03",period=2)]:
            stream=[original,stop,make("05","Shot")]
            self.assertFalse(events.offensive_shot(stream,0))
            self.assertIsNone(events.next_action(stream,0)[0])
        self.assertTrue(events.offensive_shot([make("01","Shot",name="Corner")],0))

    def test_ignore_contactless_actions(self):
        q=[make("01",name="Corner"),make("02","Pressure",side=2),make("06","Clearance",side=2),make("11","Shot")]
        z,why=events.next_action(q,0)
        self.assertEqual(("ok",[0,68],False,5.),(why,z["point"],z["own"],z["delay"]))
        self.assertTrue(events.offensive_shot(q,0))
        q[2]=make("06.001","Clearance",side=2)
        q[3]=make("11.001","Shot")
        self.assertIsNone(events.next_action(q,0)[0])
        self.assertFalse(events.offensive_shot(q,0))

    def test_short_and_area_are_disjoint(self):
        a=make("00",name="Corner")
        a["pass"]["end_location"]=[120,17]
        b=make("03",name="Corner")
        b["pass"]["end_location"]=[104,32]
        b["pass"]["outcome"]={"name":"Unknown"}
        x=events.counts([events.extract([e],0)for e in (a,b,make("00","Shot",name="Corner"))])
        self.assertEqual([x[h]for h in ("total","short","inside","area","complete","lost","missing","hit")],
                         [3,1,2,1,1,2,3,1])

    def test_match_cardinality_team_and_side(self):
        def one(x,own):return {"point":[x,32],"own":own,"side":"left"}
        z=dict(code="A",game=2,plot=[one(82,True),one(84,False),dict(one(81,False),point=None)],
               first=dict(total=4,contact=3),observations=[one(82.2,True),one(80.2,False)],other=dict(total=2))
        def hit(same=True,by_team=False):return scoring.trial(z,z,"end","same"if same else"opposite",by_team)
        self.assertEqual((hit()["located"],hit()["target"],hit()["hit1"],hit()["hit2"]),(2,3,1,2))
        self.assertEqual(hit(by_team=True)["hits"],1)
        self.assertEqual(hit(False)["hit10"],0)

    def test_stroke_is_unique_with_matching_fill(self):
        p=["S",0,0,9,8]
        d=dict(scales=[[2,0,0,2,1,0]]*3,field=[[0,0,70,100],[14.8400002,0.,40.32,16.5]],
               paths=[["S",0,50,70,50],["f",*p[1:]],p])
        self.assertEqual(tables.strokes(d)[0],[[0,0,9,8]])
        d["paths"].pop()
        with self.assertRaises(ValueError):tables.strokes(d)

    def test_control_is_one_to_one_within_country(self):
        rows=[dict(game=x,code=y) for x,y in [(1,"A"),(4,"A"),(8,"A"),(3,"B"),(7,"B")]]
        self.assertEqual({i:v["game"]for i,v in scoring.rotate(rows).items()},
                         {(1,"A"):4,(4,"A"):8,(8,"A"):1,(3,"B"):7,(7,"B"):3})


class Wall(unittest.TestCase):
    def test_last_available_time(self):
        samples=np.array([100000,185000,240000])
        read=wall.ticks(samples,np.array([99999,100000,145000,145001,184999,187001,239999]))
        self.assertEqual(read.tolist(),[-1,0,0,-1,-1,1,-1])

    def test_defenders_only(self):
        def player(x,y,teammate=False,**v):return dict(location=[x,y],teammate=teammate,**v)
        event={"location":[96,40]}
        common=[player(105,40)]*3
        z=common+[player(105,40,keeper=True),player(105,40,teammate=True),player(105,49),player(101,39)]
        self.assertIsNone(wall.geometry(event,None,"views"))
        self.assertEqual(wall.geometry(event,z,"views"),dict(row=3,seen=5))

    def test_live_display_versus_instant(self):
        data=dict(group="direct",views=dict(row=3),shot=None,predictions=[[["taker",0,None],["yes",4,0],["moving",4,200],["yes",4,0]]]*5)
        wall.permit(data["predictions"])
        z=pack.summarize("direct",[(1,data)],"wide",0)
        self.assertEqual([z[k]for k in ("shown","lag","yes","inherited","viewsManyShown","gain","loss")],[1,200,0,1,1,1,0])

    def test_legal_samples_and_distance_gaps(self):
        for n in range(1,152):
            g=replay.grid(n)
            target=np.arange(len(g))*100
            self.assertTrue(((g*40<=target)&(target<(g+1)*40)).all())
            self.assertLessEqual(g[-1],n-1)
            self.assertLess((n-1)*40,target[-1]+100)
        q=np.array([[[0,0],[1,0],[1.25,0]],[[0,0],[.3,0],[.51,0]],[[0,0],[3.5,0],[3.55,-3]],
                    [[0,0],[np.nan,0],[.8,0]],[[0,0],[-.2,0],[.4,0]]])
        self.assertEqual(replay.choices(q,replay.eligible(q)).tolist(),[[0,1,1],[0,0,0],[0,0,1],[2,2,2],[2,2,2]])

    def test_clocks_never_round_up(self):
        q=[dict(period=2,utc=100.,first=100,last=350)]
        self.assertEqual(status.locate(102.199,q),(2,2199))
        self.assertEqual(status.at(2199,0,[(k,k)for k in range(25)]),(21,21))
        self.assertIsNone(status.at(2199,500,[(k,k)for k in range(25)]))
        with self.assertRaises(ValueError):status.locate(110.002,q)

    def test_near_uses_union_and_includes_both_edges(self):
        for shift in (0,-15000):
            f=[15000,15100,15401,15401]
            exp=[any(abs(100*k-t-shift)<=2000 for t in f)for k in range(201)]
            self.assertEqual(status.near(f,201,2000,shift).tolist(),exp)
        self.assertFalse(status.near([],9,2000).any())

    def test_no_gap_bridging_between_halves(self):
        a,b=status.intervals([True,True,False,False,True,False,True,True])
        self.assertEqual([a.tolist(),b.tolist()],[[0,4,6],[2,1,2]])
        q=np.array([[[0,0],[3,3],[0,3],[0,0],[4,4]]]*3)
        rows=status.spans(q,np.array([1,1,0,0,-1]),[201])
        z=pack.aggregate(rows,"wide","all")
        self.assertEqual([z[k]for k in ("ticks","shown","fresh","near","stretches","longest")],[5,3,2,3,2,2])
        self.assertEqual(pack.aggregate(rows,"strict","unknown")["shown"],1)

    def test_batch_preserves_current_and_prior_signal(self):
        xy=np.tile(np.array([[80.,34],[79.5,34],[89,34],[89,35],[89,33]]),(391,1,1))
        xy[204:225,0,1]+=6
        meta=dict(players=[dict(side=s)for s in "HAAA"])
        with replay.engine()as run:
            whole=replay.half_input(meta,xy,run)[0]
            with patch.object(replay,"BATCH",35):
                partial=replay.half_input(meta,xy,run)[0]
        self.assertTrue(np.array_equal(whole,partial))
        self.assertTrue(np.any(whole[0,:,0]>0))
        self.assertTrue(np.any(whole[0,:,1]>whole[0,:,0]))


if __name__=="__main__":unittest.main()

