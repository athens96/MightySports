"""Sharp thresholds, cross-release retrieval bounds and de-duplicated cases."""
from __future__ import annotations

from unittest import TestCase
from unittest.mock import patch
import numpy as np

import sideline_images as data
import sideline_match as sl


def flat(n=80):
    return np.full((data.H,data.W),n,np.uint8)


class TestCriteria(TestCase):
    def test_equal_mean_error_boundary(self):
        ref = flat()
        cur = flat(88)
        q = data.difference(ref,cur)
        self.assertEqual([q[k] for k in ("mean","rms","hit","same","low")],[8,0,1,0,1])
        self.assertEqual(data.difference(ref,cur+1)["hit"],0)
        self.assertEqual(data.difference(cur,cur)["same"],1)
        cur[::2] += 4
        cur[1::2] -= 4
        q = data.difference(ref,cur)
        self.assertEqual((q["rms"],q["hit"]),(4,1))
        cur[::2] += 1
        cur[1::2] -= 1
        self.assertEqual(data.difference(ref,cur)["hit"],0)
        self.assertFalse(data.difference(cur,cur)["low"])

    def test_normalized_equal_scales(self):
        rng = np.random.default_rng(822)
        ref = rng.integers(0,255,(data.H,data.W,3),dtype=np.uint8)
        s,l = [data.reduced(np.repeat(np.repeat(ref,k,axis=0),k,axis=1)) for k in (6,12)]
        self.assertTrue(np.array_equal(s,l))
        self.assertEqual(data.difference(s,l)["hit"],1)

    def test_bound_cannot_remove_valid_candidates(self):
        rng = np.random.default_rng(1210)
        a = rng.integers(20,225,(77,data.H,data.W),dtype=np.uint8)
        b = a[::2]+rng.integers(-5,6,a[::2].shape,dtype=np.int16)
        b = b.astype(np.uint8)
        c = np.zeros_like(a[0])+120
        a = np.concatenate([a,c[None],a[:2]])
        boundary = c+4
        boundary[:,:80] += 8
        b = np.concatenate([b,boundary[None],a[:5]])
        with patch.object(sl,"STRIDE",5):
            found = {(int(i),int(j)) for ii,jj in sl.possible(sl.summary(a),sl.summary(b))
                     for i,j in zip(ii,jj)}
        exact = {(i,j) for i,t in enumerate(a) for j,u in enumerate(b) if data.difference(t,u)["hit"]}
        self.assertIn((77,39),exact)
        self.assertTrue(exact<=found)
        self.assertTrue(all((n*2,n) in found for n in range(39)))

    def test_same_block_average_not_a_match(self):
        a = np.stack([flat()])
        b = a.copy()
        b[:,::2] += 63
        b[:,1::2] -= 63
        matches,results = sl.compare(a,["A"],["train"],sl.summary(a),"c","train",b)
        self.assertFalse(matches["train"])
        self.assertEqual((results[0]["coarse"],results[0]["flag"]),(1,0))

    def test_repeated_frames_and_photo_ids(self):
        a = np.stack([flat(),flat(225),flat()])
        b = np.stack([flat(),flat(80),flat(82)])
        index,stats = sl.compare(a,["A","B","C"],["train","test","train"],sl.summary(a),"s","valid",b)
        q = sl.row(index["train"])
        self.assertEqual(tuple(q[k] for k in ("photos","frames","exact","flag","videos","weak")),(2,3,4,6,1,6))
        self.assertIsNone(stats[1]["bestRMS"])
        t = sl.row(index["train"]+[dict(v,clip="t") for v in index["train"]])
        self.assertEqual((t["photos"],t["frames"],t["videos"]),(2,6,2))

