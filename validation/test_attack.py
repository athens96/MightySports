"""Guard tests for timing, separation and scoring. No real observations counted here."""
from __future__ import annotations

import unittest
import numpy as np

import attack_alerts as a
import attack_features as f
import attack_models as m
import attack_score as s
import attack_pack as p
import ussf_outcomes as risk


class Geometry(unittest.TestCase):
    @staticmethod
    def layout():
        rng=np.random.default_rng(174)
        xy=rng.uniform((0,0),(105,68),(175,7,2))
        xy[:,0,0]=20+np.arange(len(xy))*.3
        xy[:,0,1]=32.
        xy[:45,1]=xy[:45,0]
        xy[45:65,5]=xy[45:65,0]
        xy[65:115,2]=xy[65:115,0]
        xy[115:,1]=xy[115:,0]
        xy[8:15,0]=np.nan
        xy[89:91,2]=np.nan
        xy[170:,1:]=np.nan
        return xy,np.array(["H"]*3+["A"]*3)

    def test_rotation_team_and_clock(self):
        x,t=self.layout()
        base,ok,header,ball=f.compute(x,t,1,"H")
        other,seen,cols,n=f.compute([105.,68.]-x,np.where(t=="H","A","H"),-1,"A")
        self.assertEqual((header,ball,n,len(cols)),(cols,69,69,144))
        np.testing.assert_array_equal(ok,seen)
        np.testing.assert_allclose(base,other,atol=2.e-5)
        for stop in (1,12,14,46,80,81,124,158,171,175):
            crop=f.compute(x[max(0,stop-81):stop],t,1,"H")[0]
            np.testing.assert_allclose(base[stop-1],crop[-1],atol=2.e-5)
        self.assertEqual(base[65,header.index("changeAge")],0.)
        self.assertEqual(base[115,header.index("receiptAge")],0.)
        self.assertEqual(base[174,header.index("team_players")],0.)
        self.assertEqual(ok[8:16].tolist(),[True]*5+[False,False,True])

    def test_jump_missing_edge(self):
        x=np.full((12,1,2),np.nan)
        x[1:5,0]=[(0,0),(5.4,0),(15,10),(105,68)]
        x[6,0]=[109,34]
        b,ok,seen,_=f.path(x)
        self.assertEqual(np.flatnonzero(seen).tolist(),[1,2,3,4])
        self.assertEqual(np.flatnonzero(ok).tolist(),list(range(1,10)))
        self.assertEqual(b["jump_10"][4],2)
        self.assertAlmostEqual(b["net_10"][4],5.4)
        self.assertEqual(b["x"][10],0.)

    def test_ball_only_cannot_see_players(self):
        x,t=self.layout()
        b,ok,_,n=f.compute(x,t,1,"H")
        x[:,1:]=np.nan
        q,other,_,_=f.compute(x,t,1,"H")
        np.testing.assert_array_equal(b[:,:n],q[:,:n])
        np.testing.assert_array_equal(ok,other)
        self.assertFalse(np.allclose(b,q))


class Validation(unittest.TestCase):
    def test_neither_club_can_train_or_calibrate(self):
        clubs={str(i):(i+100,i+101) for i in range(12)}
        clubs.update({"test":(1,2),"also":(2,1),"old":(7,1),"past":(2,10)})
        g=m.split(clubs,(2,1))
        self.assertEqual(g["test"],["also","test"])
        self.assertEqual(g["skip"],["old","past"])
        self.assertEqual((len(g["fit"]),len(g["tune"])),(9,3))
        self.assertFalse(set(g["fit"])&set(g["tune"]))
        self.assertEqual(g,m.split(dict(reversed(list(clubs.items()))),(1,2)))
        with self.assertRaisesRegex(ValueError,"blocked target"):
            m.tag_training("also","counter",None,None,g)
        with self.assertRaisesRegex(ValueError,"blocked calibration"):
            a.sweep("old","direct",None,g["tune"])

    def test_alarm_tie_missing_half_and_cooldown(self):
        time=np.arange(0,80,2)
        halves=1+(time>=46)
        v=np.zeros((2,len(time)),dtype="i1")
        v[:,0]=63
        v[0,1:4]=64
        v[:,4]=-1
        v[0,5:7]=61
        v[0,13:15]=62
        v[1,16:18]=64
        v[0,21:26]=64
        pos,side=a.alerts(time,halves,v,61)
        self.assertEqual(time[pos].tolist(),[4,34,44,48])
        self.assertEqual(side.tolist(),[0,1,0,0])
        self.assertEqual(len(a.alerts(time,halves,v,None)[0]),0)
        a.validate(time,halves,v)
        for k in range(1,len(time)+1):
            got=a.alerts(time[:k],halves[:k],v[:,:k],61)
            np.testing.assert_array_equal(got[0],pos[pos<k])
        v[0,4]=1
        with self.assertRaises(ValueError):
            a.validate(time,halves,v)

    def test_exact_f1_and_abstention(self):
        self.assertEqual(a.select([(3,6,4),(2,2,4),(2,2,4)],"balanced"),3)
        self.assertEqual(a.select([(3,6,4),(2,2,4)],"selective"),1)
        self.assertIsNone(a.select([(3,7,4),(3,3,4)],"selective"))
        self.assertEqual(a.select([(0,0,3),(0,4,3)],"balanced"),2)
        with self.assertRaises(ValueError):
            a.select([(2,1,2)],"balanced")

    def test_endpoint_and_unmatched_decomposition(self):
        t=np.arange(0,42,2)
        period=1+(t>=30)
        ref=dict(scene=1,side="H",kind="counter",owner="H",index=0,start=3,end=14,phase="transition")
        other=dict(ref,kind=None,side="A",index=1,start=14,end=18,phase="create")
        events=[dict(scene=1,t=k,kind="counter",side=side,vote=40)for k,side in (
            (4,"H"),(6,"H"),(8,"A"),(14,"H"),(18,"H"))]
        v=s.score(events,[ref,other],[ref],t,period,t>=2)
        self.assertEqual(v["cases"],[[0,1,1,1,1,"transition"]])
        self.assertEqual(v["unmatched"],dict(own=1,other=1,repeat=1,unmarked=1))
        self.assertEqual(v["scores"]["inside"]["tp"],1)
        self.assertEqual(v["scores"]["opposite"]["tp"],1)
        self.assertEqual([e[4]for e in v["events"]],["hit","repeat","other","own","unmarked"])

    def test_paired_replicates_with_abstention(self):
        left=[dict(tp=0,pred=0,ref=2),dict(tp=1,pred=2,ref=1)]
        right=[dict(tp=1,pred=1,ref=2),dict(tp=0,pred=0,ref=1)]
        q=p.compare(left,right,np.array([[0,0],[1,1],[0,1]]))
        self.assertEqual(q["delta"]["precision"],dict(n=1,interval=[.5,.5]))
        self.assertEqual(q["delta"]["recall"]["n"],3)
        with self.assertRaisesRegex(ValueError,"different phase"):
            p.compare(left,right[::-1],np.ones((1,2),dtype=int))


class Outcomes(unittest.TestCase):
    def test_equal_scores_rank_as_a_group(self):
        y=np.array([0,1,1,0])
        p=np.array([.2,.2,.8,.9])
        self.assertEqual(risk.auc(y,p),(.375,.5))
        self.assertEqual(risk.auc(y,np.zeros_like(y)),(.5,.5))
        self.assertEqual(risk.auc(y,y),(1.,1.))
        self.assertEqual(risk.auc(y,1-y),(0.,.5))
        self.assertEqual(risk.auc(y[:1],p[:1]),(None,None))
        self.assertEqual(risk.metrics(y,p,None)["selected"],0)
        with self.assertRaises(ValueError):
            risk.metrics(y,p+1.,.5)

    def test_fit_statistics_do_not_include_evaluation_labels(self):
        train=dict(y=np.array([0,0,1,1]),matrix=np.zeros((4,2,18)))
        target=dict(matrix=np.ones((3,2,18)))
        for arm in risk.ARMS:
            fit,pred=risk.infer(train,target,arm)
            self.assertEqual(len(fit),4)
            np.testing.assert_allclose(pred,.5,atol=1.e-6)


if __name__=="__main__":
    unittest.main()

