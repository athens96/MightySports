"""Reference checks, disjoint groups and full high-error quantiles."""
import unittest

import numpy as np
import field_changes as change
import field_hist as hist
import field_metrics as m
import change_pack


class Changes(unittest.TestCase):
    def test_no_crossing_of_gaps_or_sideline(self):
        x=np.array([[[0.,0.],[3.,2.]],[[4.,0.],[2.,2.]],[[8.00001,0.],[1.,2.]],
          [[np.nan,np.nan],[-4.,2.]],[[73.,43.],[56.,2.]],[[68.,43.],[58.,2.]]])
        steps,ok,marked,near=change.flags(x)
        self.assertEqual(ok.sum(),6)
        self.assertEqual(np.argwhere(marked).tolist(),[[4,0],[4,1]])
        self.assertTrue(near.all())

    def test_window_wrap_and_merge(self):
        x=np.zeros((28,3,2))
        x[1:11,1,0]=13
        x[-1,2,1]=10
        _,_,_,near=change.flags(x)
        self.assertEqual(np.flatnonzero(near[:,1]).tolist(),list(range(17)))
        self.assertEqual(np.flatnonzero(near[:,2]).tolist(),list(range(21,28)))
        self.assertFalse(near[:,0].any())

    def test_swap_shape_does_not_count_partial_crossing_or_ball(self):
        x=np.array([[[2.,2.],[2.,2.],[9.,2.],[3.,6.],[10.,5.]],
                    [[9.,2.],[9.,2.],[2.5,2.],[2.,2.],[8.,2.]]])
        players=[{"side":k}for k in 'HHAA']
        self.assertEqual(change.reciprocal(x,1,1,players),(True,False))
        x[1,2]=[1.499,2.]
        self.assertEqual(change.reciprocal(x,1,1,players),(False,False))
        x[0,3]=[9.,2.]
        self.assertEqual(change.reciprocal(x,1,1,players),(False,True))
        x[0,3]=[9.,2.6]
        self.assertEqual(change.reciprocal(x,1,1,players),(False,False))

    def test_every_reference_counted_even_when_display_is_missing(self):
        src=np.zeros((5,2,2))
        src[3,1]=np.nan
        q=np.ones((5,2,4))
        q[:,:,:2]=0
        q[1,0,2]=0
        q[2,1,0]=10.000001
        ref=m.references(src,4.)
        near=np.array([[0,0],[1,0],[0,1],[1,1],[0,0]],bool)
        mask=np.ones((5,1),bool)
        points=m.distances(src,ref,q)
        all_rows=m.placement(src,ref,points,mask)[0]
        parts=change.partition(points,mask,ref,near,all_rows)
        out=change_pack.group([parts],all_rows)
        self.assertEqual((out["around"]["reference"],out["around"]["covered"],out["around"]["over10"]),(3,2,1))
        self.assertEqual(out["other"]["covered"],6)
        with self.assertRaises(ValueError):
            change_pack.group([parts],dict(all_rows,at100=4))

    def test_quantiles_include_every_millimetre_in_tail(self):
        a=np.array([0.,.1,.19,.3,.4,.5,.8,.9,14.,21.5])[:,None]
        z=np.ones_like(a,bool)
        bins=np.bincount(np.minimum(np.rint(a[:,0]*1000),m.LIMIT).astype(int),minlength=hist.SIZE)
        sizes=hist.include(bins,dict(covered=z,error=a),z)
        merged=hist.combine([sizes,sizes])
        q=hist.result(dict(covered=20,reference=21,at100=16,sumMM=a.sum()*2000),merged)
        self.assertEqual((q["p90"],q["median"]),(14.,.4))
        self.assertEqual(q["mae"],round(float(a.mean()),7))
        with self.assertRaises(ValueError):
            hist.combine([sizes[:hist.SIZE]])

    def test_p90_of_empty_slice_is_not_a_zero_distance(self):
        t=dict(covered=0,reference=32,at100=0,sumMM=0)
        q=hist.result(t,np.zeros(hist.SIZE,np.int64))
        self.assertEqual((q["median"],q["p90"],q["mae"],q["coverage"]),(None,None,None,0.))


if __name__=="__main__":
    unittest.main()

