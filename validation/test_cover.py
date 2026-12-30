"""Contracts for the held-team and two-source compactness comparisons."""
import unittest
import numpy as np
from cover_points import features,hindsight,limits
from cover_fit import train,infer,training_set,retained
from cover_score import check_owner,scoreboard,calibration
from euro_replay import clock,frames


def formation(start=20):
    return {i:(start+2*i,10+i) for i in range(5)}


class CoverTest(unittest.TestCase):
    def test_future_cannot_influence_live_gate(self):
        class Causal(dict):
            def get(self,k,*args):
                if k>10:
                    raise AssertionError("read future")
                return super().get(k,*args)
        d=Causal({i:formation()for i in range(10,12)})
        a=features(d,10,10,[30,35])
        d[11][9]=(69,45)
        self.assertEqual(features(d,10,10,[30,35]),a)
        self.assertGreater(hindsight(dict(d),10,10)["next12"],30)

    def test_no_carry_through_missing_measurements(self):
        d={i:formation() for i in range(11)}
        d[8][9]=(72,61)
        self.assertGreater(limits(d,10,10).low12,30)
        d[9]={}
        self.assertEqual(limits(d,10,10).low12,8)
        self.assertGreater(limits(d,10,5).low12,30)
        d.pop(9)
        self.assertEqual(limits(d,10,10).span,0)

    def test_upper_requires_ten_named_outfielders(self):
        d={10:formation(),9:{i:(22+i,32)for i in range(5,10)}}
        q=features(d,10,10,[42,33])
        scores={"current":.89,"memory":.90}
        choices=retained(q,scores)
        self.assertAlmostEqual(q["high12"],12.2)
        self.assertIn("upper12",choices)
        self.assertNotIn("current90",choices)
        self.assertIn("memory90",choices)
        d[9][11]=(21,52)
        self.assertIsNone(limits(d,10,10).high12)

    def test_flip_invariant_and_physical_radius(self):
        d={10:formation(),9:formation(43)}
        q=features(d,10,10,[60,40])
        other={t:{j:(105-x,68-y)for j,(x,y) in players.items()}for t,players in d.items()}
        self.assertEqual(q,features(other,10,10,[45,28]))
        self.assertAlmostEqual(q["low8"],30.2)
        self.assertAlmostEqual(q["low12"],29.8)
        keep=retained(q,{"current":.2,"memory":.1})
        self.assertNotIn("lower8",keep)
        self.assertIn("lower12",keep)

    def test_two_clubs_and_return_fixture(self):
        teams={"a":"AB","b":"CA","c":"BA","d":"DE","e":"EB"}
        q={k:{"clubs":list(v)}for k,v in teams.items()}
        self.assertEqual(training_set(q,"a"),["d"])

    def test_score_with_intercept_and_constant_input(self):
        xs=[dict(x=i,y=1)for i in range(6)]
        model=train(xs,np.array([0,0,0,1,1,1]),("x","y"))
        predictions=infer(model,xs)
        self.assertTrue(all(0<a<b<1 for a,b in zip(predictions,predictions[1:])))
        self.assertAlmostEqual(sum(predictions),3)
        self.assertEqual(infer(model,[xs[-1]]),[predictions[-1]])

    def test_calibration_denominator_keeps_zeros(self):
        labels={1:True,2:False,3:True}
        p={i:dict(memory=x,current=x)for i,x in enumerate([.90,1.,0.],1)}
        q=calibration(labels,labels,p,dict(positive=5,total=10))
        m=[r for r in q if r["model"]=="memory"]
        self.assertEqual(len(m),10)
        self.assertEqual(m[-1]["n"],2)
        self.assertEqual(m[0]["met"],1)
        self.assertAlmostEqual(sum(r["brier"]for r in m),2.01)

    def test_period_and_ball_release(self):
        legal=[dict(period=2,time="45:00.00",frame=1700),dict(period=2,time="45:00.10",frame=1701)]
        self.assertEqual(clock(legal,2),1700)
        legal[1]["frame"]+=1
        with self.assertRaises(ValueError):
            clock(legal,2)
        raw=[([[1,"H","player",0,0,0,0,50,30]],[],[51.2,30])]
        self.assertIsNone(next(frames(raw,1,10,"id"))["owner"])
        self.assertEqual(next(frames(raw,1,5,"id"))["owner"],1)

    def test_anonymous_cannot_become_source_player(self):
        rows=[]
        for i,(ref,owner,side)in enumerate([(5,5,"H"),(None,7,None),(3,None,"A"),(2,10_000_000,"A")]):
            rec=dict(owner=owner,side="H"if owner else None,compact="wait",n=None)
            rows.append(dict(t=i,ref=ref,side=side,position=True,extra=0,id=rec,team=rec))
        d=scoreboard(rows)["team"]["owner"]
        self.assertEqual(d,check_owner(rows,"id","owner"))
        self.assertEqual((d["hit"],d["overlap"],d["issued"],d["target"]),(1,2,3,3))


if __name__=="__main__":
    unittest.main()

