"""The visibility test must not impute, extrapolate or count subsets as games."""
import unittest
from itertools import product
import numpy as np
import block_limits as limits


class ObservationBounds(unittest.TestCase):
    def test_bounds_include_every_extreme_completion(self):
        rng=np.random.default_rng(878866)
        pos=np.asarray([0.,5.,25.,34.999,35.,47.,61.,69.999,70.,83.,105.])
        ball=rng.choice(pos,size=400)
        for n in (8,9,10):
            seen=rng.choice(pos,size=(len(ball),n))
            observed=limits.geometry(seen,ball)
            for choices in product((0.,35.,70.,105.),repeat=10-n):
                all_x=np.column_stack([seen,np.broadcast_to(choices,(len(ball),10-n))])
                full=limits.geometry(all_x,ball)
                row=limits.signals(observed,full)
                self.assertLessEqual(row["fixedZone"],row["sameZone"])
                self.assertLessEqual(row["fixedOther"],row["sameClass"])
                self.assertEqual(row["n"],len(ball))

    def test_thresholds_and_new_gap(self):
        # A defender on the ball's goal-line coordinate counts, exactly 32 m is allowed.
        x=np.asarray([[19.,20.,23.,30.,35.,35.,39.,40.,43.,51.]])
        ball=np.array([35.])
        full=limits.geometry(x,ball)
        self.assertEqual(full['tight'].tolist(),[2])
        a=limits.geometry(x[:,1:],ball)
        self.assertFalse(a['fixedOther'][0])
        self.assertEqual(limits.signals(a,full)['lost'],1)
        x[0,9]+=1
        long=limits.geometry(x,ball)
        self.assertTrue(long['fixedOther'][0])
        b=limits.geometry(x[:,:9],ball)
        self.assertEqual(limits.signals(b,long)['appears'],1)

    def test_evidence_of_abstention(self):
        x=np.asarray([[7.,8.,9.,10.,28.,29.,30.,37.],[8.,9.,19.,20.,45.,56.,57.,59.]])
        f=limits.geometry(x,np.asarray([9.,58.]))
        self.assertEqual(f['fixedOther'].tolist(),[True,True])
        self.assertEqual(f['fixedZone'].tolist(),[True,False])
        with self.assertRaises(ValueError):
            limits.geometry(x[:,:7],np.asarray([10.,40.]))
        with self.assertRaises(ValueError):
            limits.signals(f,limits.geometry(np.zeros((2,10)),np.asarray([9.,58.])))

    def test_order_and_mask_totals(self):
        x=np.arange(10.,dtype='f8')[None,:]
        points=np.stack((x,np.zeros_like(x)),axis=2)
        ball=np.array([[3.5,0.]])
        masks=dict(limits.masked(points,ball,9))
        self.assertEqual(set(masks),set(limits.MASKS))
        self.assertEqual(masks["low"].tolist(),[ [list(range(1,10))] ])
        self.assertEqual(set(masks["near"].reshape(-1)),set(range(10))-{3})
        self.assertEqual(set(masks["far"].reshape(-1)),set(range(10))-{9})
        self.assertEqual(len({tuple(v) for v in masks['every'][0]}),10)
        stats=limits.removed(points,ball)
        self.assertEqual([r["n"]for r in stats if r["choice"]=="every"],[45,10])
        self.assertTrue(all(q["points"]==1 for q in stats))

    def test_cluster_weights_and_consistency(self):
        x=np.arange(10.,dtype='f8')[None,:]
        pts=np.stack((x,np.zeros_like(x)),axis=2)
        data=[{"rows":limits.removed(pts,np.asarray([[b,0.]]))}for b in (1.,5.,6.)]
        counts=limits.pooled(data)
        self.assertEqual(counts,limits.pooled(data))
        self.assertEqual(len(counts),10)
        self.assertTrue(all(q["games"]==q["points"]==3 and q["draws"]==2000 for q in counts))
        self.assertEqual(counts[0]['n'],135)
        self.assertEqual(counts[5]['n'],30)
        self.assertTrue(all(0<=q['low']<=q['high']<=1 for q in counts))

    def test_empty_games_keep_an_empty_population(self):
        rows=limits.removed(np.empty((0,10,2)),np.empty((0,2)))
        self.assertEqual(len(rows),10)
        self.assertTrue(all(r["n"]==r["points"]==0 for r in rows))

if __name__=='__main__':
    unittest.main()
