"""Time, leakage and denominator contracts for the two Spanish fixtures."""
from __future__ import annotations
import unittest
import numpy as np

import clasico_clock as sync
from clasico_score import align,shift,after,contacts
from clasico_align import remap
from clasico_losses import gate,pair_gate


def event(t=2.,a=1,b=2,h=1):
    return dict(scene=h,side="H",track=a,other=b,t=t+1,known=t+1.2,type="pass",**{"from":t})


class ClasicoTest(unittest.TestCase):
    def test_actor_half_and_both_times(self):
        row=event()
        for other in (event(h=2),event(a=2,b=1),event(t=2.61),dict(event(),t=4)):
            self.assertFalse(align([row],[other]))
        self.assertEqual(align([row],[dict(event(),t=4)],release=True),[(0,0)])
        self.assertEqual(len(align([row,row],[row])),1)
        self.assertEqual(align([row],[event(t=2.6)]),[(0,0)])

    def test_backwards_receipt_stays_unmatched(self):
        rows=[dict(event(),receipt=.1),dict(event(),receipt=3.1)]
        self.assertEqual(align([event()],rows,receipt=True),[(0,1)])

    def test_time_prefix_excludes_late_labels(self):
        pred=[event(5*i+1)for i in range(12)]
        refs=[event(5*i+1.5)for i in range(12)]
        self.assertEqual(shift(pred[:-1],refs),(11,0.))
        self.assertEqual(shift(pred,refs),(12,-.5))
        pred.extend([event(612),event(590)])
        refs.extend([event(613.5),event(602)])
        self.assertEqual(shift(pred,refs),(12,-.5))
        self.assertEqual(after(pred,refs,-.5)["total"],1)

    def test_anchor_filter_strips_pass_and_receipt(self):
        rows=[dict(type={"name":kind},timestamp="00:00:01.100",period=1,player={"id":9})
              for kind in ("Pass","Carry","Ball Receipt*","Duel","Shot","Half Start")]
        self.assertEqual(sync.anchors(rows,{9:("A",17)}),[(1,1.1,17,"Duel"),(1,1.1,17,"Shot")])

    def test_same_second_is_one_vote(self):
        clean=[([[3,"H","player",0,0,0,0,40,21]],[],[40,21])for _ in range(24)]
        sec,grid=sync.score_grid(clean,[(1.1,3,"Duel"),(1.2,3,"Shot")])
        self.assertEqual(sec.tolist(),[1])
        self.assertLessEqual(grid.max(),1.)
        self.assertFalse(sync.choose(grid)["agreed"])
        with self.assertRaises(ValueError):
            sync.score_grid(clean,[(1.1,3,"Pass")])

    def test_live_offset_has_no_future_anchors(self):
        seconds=np.array([20,22,24,80,81,82,84])
        a=np.zeros((len(seconds),601))
        a[:3,316]=1
        a[3:,253]=.9
        old=list(sync.windows(seconds,a,140,"previous"))
        self.assertEqual(old[4]["t"],60)
        self.assertEqual(old[4]["offset"],1.6)
        self.assertEqual(old[4]["anchors"],3)
        self.assertFalse(old[8]["agreed"])
        self.assertEqual(old[8]["offset"],1.6)
        a[3:,253]=1
        recent=list(sync.windows(seconds,a,140,"previous"))
        self.assertEqual(old[:8],recent[:8])
        self.assertEqual(recent[8]["offset"],-4.7)

    def test_apply_only_at_detection_time(self):
        row=event(14.)
        x,slot=remap([row],[dict(t=0,offset=1.2),dict(t=15,offset=-.8)])
        self.assertEqual(slot,[1])
        self.assertEqual(x[0]["from"],14.8)
        self.assertEqual(x[0]["known"],16.)
        self.assertEqual(row["from"],14.)

    def test_contact_and_order_are_separate(self):
        r=event()
        out=contacts([[1,2.52,1,2.62],[1,2.5,2,2.6]],[r],[])
        self.assertEqual(out["order"],1)
        self.assertEqual(out["hit"],0)
        with self.assertRaises(ValueError):
            contacts([], [r],[(0,0)])

    def test_endpoints_must_share_one_offset(self):
        seen=lambda k:({k:(33,32)},[33,32],k,k)
        data={140:seen(1),202:seen(2)}
        plan=[dict(t=0,offset=-.5),dict(t=15,offset=4.7)]
        # First point of the pass fits the earlier clock, last fits the next.
        self.assertEqual(pair_gate(data,event(14.5),plan,1.55),(6,6,1))

    def test_endpoint_losses_keep_distinct_gates(self):
        d={1:({2:(17,18)},None,None,None)}
        self.assertEqual(gate(d,.1,1,1.55),1)
        self.assertEqual(gate(d,.1,2,1.55),2)
        for b,o,c,n in (([20,18],None,None,3),([18,18],1,None,4),([18,18],2,None,5),([18,18],2,2,6)):
            self.assertEqual(gate({1:(d[1][0],b,o,c)},.1,2,1.55),n)


if __name__=="__main__":
    unittest.main()

