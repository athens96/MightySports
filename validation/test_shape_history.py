import unittest

import numpy as np
import shape_history as h
import shape_forest as m
import shape_counts as s


class MemoryTest(unittest.TestCase):
    def setUp(self):
        self.t = np.arange(42)
        self.period = np.ones(42, dtype=int)
        self.xy = np.full((42,6,2), 10., dtype=float)
        self.seen = np.zeros((42,6), dtype=bool)
        self.seen[0,0] = self.seen[20,1] = self.seen[29,2] = self.seen[30,3] = True
        self.seen[31] = True
        self.xy[31:] = 18.

    def selection(self,key):
        return h.points_at(self.t,self.period,self.xy,self.seen,np.arange(6),30,key)

    def test_never_use_a_later_detection(self):
        self.assertEqual(self.selection("now"),{3:(10.,10.,0)})
        self.assertEqual(self.selection("sec1"),{1:(10.,10.,10),2:(10.,10.,1),3:(10.,10.,0)})
        self.assertEqual(self.selection("sec3")[0],(10.,10.,30))
        self.assertEqual(len(self.selection("provider")),6)
        self.xy[30,:3] = 61.
        self.assertEqual(self.selection("sec1")[1],(10.,10.,10))

    def test_discontinuous_and_outside(self):
        self.period[:24]=0
        self.assertEqual(set(self.selection("sec3")),{2,3})
        self.t[30:]+=1
        self.assertEqual(self.selection("sec3"),self.selection("now"))
        self.t[30:]-=1
        self.seen[30,2]=True
        self.xy[30,2]=[22,-.1]
        self.assertNotIn(2,self.selection("sec3"))

    def test_identity_renumbering_and_half_rotation(self):
        q={k:(k*4.,(k%5)*10.,k) for k in range(10)}
        u={30-k:(105-x,68-y,t)for k,(x,y,t) in q.items()}
        self.assertEqual(h.geometry(q,1,6),h.geometry(u,-1,6))
        self.assertIsNone(h.geometry(q,1,4))
        self.assertIsNone(h.geometry(q|{10:(13,8,2)},1,5))
        self.assertIsNotNone(h.geometry({k:v for k,v in q.items()if k<5},1,5))

    def test_scores_separate_silence_wrong_name_and_unstructured(self):
        r=s.measure(["442","343","0","0","352"],["442","352","451",None,None])
        self.assertEqual((r["n"],r["negative"],r["falsePresence"],r["suppressed"]),(5,2,1,2))
        self.assertEqual([r[k]["tp"]for k in ("exact","back","presence")],[1,2,2])
        self.assertEqual((r["wrongName"],r["noAnswer"]),(1,1))
        self.assertEqual(r["exact"]["fp"],2)
        self.assertEqual(r["exact"]["fn"],2)
        self.assertIsNone(s.measure([],[])["exact"]["f1"])

    def test_break_ties_choose_threshold_or_hold_everything(self):
        votes=np.zeros((2,len(h.NAMES)),np.int32)
        votes[0,:2]=48
        votes[1,1:3]=48
        labels,counts=m.winner(votes)
        self.assertEqual(labels.tolist(),[0,1])
        x=np.array([[2,70]]*50+[[2,39]]*5,np.int32)
        y=np.array([2]*40+[0]*15)
        self.assertEqual(m.choose(x,y),{"minimum":40,"correct":40,"n":50})
        y[0]=-1
        self.assertIsNone(m.choose(x,y)["minimum"])
        hold=dict(classes=[1]*len(h.NAMES),common=3,rule=dict(minimum=None))
        out=s.decode([2,70],True,hold,dict(top=None,clear=False))
        self.assertEqual(out["guess"],h.NAMES[2])
        self.assertIsNone(out["careful"])

    def test_pairs_keep_losses(self):
        z=s.transition(["442","343","0","0","451"],["442","442",None,"343",None],
                       ["352","343","343",None,"451"])
        self.assertEqual((z["gain"],z["loss"],z["changed"]),(2,1,2))
        self.assertEqual((z["new"],z["newTrue"],z["newFalse"]),(2,1,1))
        self.assertEqual((z["addedNegative"],z["removedNegative"]),(1,1))

    @unittest.skipUnless(len(list(m.attack_models.f.BASE.glob("*.npz"))) >= 20, "needs prepared match coordinates")
    def test_no_held_club_in_fit_or_tune(self):
        teams=m.attack_models.f.clubs()
        held=[]
        for fold in m.folds():
            for key in fold["fit"]+fold["tune"]:
                self.assertFalse(set(teams[key])&set(fold["teams"]))
            held.extend(fold["test"])
        self.assertEqual(sorted(held),sorted(teams))


if __name__=="__main__":
    unittest.main()

