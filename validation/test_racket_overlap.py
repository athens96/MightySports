"""Shared frames, independent motion, known jitter, near-duplicate screening and coverage."""
from __future__ import annotations

from collections import Counter
from itertools import combinations
import unittest

import cv2 as cv
import numpy as np

import racket_pairs as pairs
import racket_views as views


def scene(n=31,shift=0):
    t = np.arange(n)[:,None,None]
    y = np.arange(90)[None,:,None]
    x = np.arange(160)[None,None,:]
    actor = ((x-(t*3+shift+20))**2 + (y-(t+15))**2 < 6**2)
    court = (x%18==2) | (y%24==9)
    return (70+30*court+125*actor).astype(np.uint8)


class TestClips(unittest.TestCase):
    def test_full_size_hash_before_thumbnail(self):
        images = np.repeat(scene(2)[:1,:,:,None],3,axis=3)
        base = np.repeat(np.repeat(images,2,axis=1),2,axis=2)[0]
        alt = base.copy()
        alt[0,0,0] += 1
        row = dict(key="X",w=320,h=180,n=3,fps=25)
        frame,key,info = views.decode(row,[(base,0),(base,40),(alt,83)])
        self.assertEqual(info["distinct"],2)
        self.assertEqual(info["errMs"],3.)
        self.assertTrue(np.array_equal(frame[0],frame[2]))
        self.assertFalse(np.array_equal(key[0],key[2]))
        with self.assertRaises(ValueError):
            views.decode(row,[(base,0)])
        with self.assertRaises(ValueError):
            views.decode(row,[(alt[:40],0)])

    def test_occurrence_counts_and_longest_run(self):
        x = pairs.same_frames("abcabc","dabcae")
        self.assertEqual(x,dict(shared=3,links=8,longest=4,left=0,right=1,identical=False))
        self.assertTrue(pairs.same_frames("aac","aac")["identical"])
        self.assertEqual(pairs.same_frames("abc","ed")["shared"],0)
        self.assertEqual(pairs.same_frames("abc","cba")["longest"],1)
        self.assertEqual(set(pairs.exact(["aac","ca","b","d","bf","bac"])),
                         {(0,1),(2,4),(0,5),(1,5),(2,5),(4,5)})

    def test_native_time_grid(self):
        self.assertEqual(pairs.offsets(25,25).shape,(0,6))
        self.assertEqual(pairs.offsets(26,25).tolist(),[[0,5,10,15,20,25]])
        self.assertEqual(pairs.offsets(29,25)[1].tolist(),[3,8,13,18,23,28])
        self.assertEqual(pairs.offsets(32,30)[-1].tolist(),[0,6,12,18,24,30])
        self.assertEqual(pairs.offsets(300,30000/1001)[-1].tolist(),[267,273,279,285,291,297])
        self.assertEqual(pairs.offsets(61,60)[-1][-1],60)
        with self.assertRaises(ValueError):
            pairs.offsets(8,0)

    def test_static_bright_or_reversed(self):
        images = scene()[::6]
        self.assertTrue(pairs.check_window(images,images)["hit"])
        self.assertTrue(pairs.check_window(images,images+8)["hit"])
        self.assertFalse(pairs.check_window(images,images+9)["hit"])
        self.assertFalse(pairs.check_window(images,images[::-1])["hit"])
        flat = images[[0]*6]
        check = pairs.check_window(flat,flat)
        self.assertFalse(check["hit"])
        self.assertIsNone(check["coarse"])
        self.assertEqual(check["error"],0.)

    def test_windows_keep_static_in_control_denominator(self):
        images = np.zeros((121,90,160),np.uint8)
        check = pairs.controls(images,pairs.offsets(121,30))
        self.assertEqual(set(check),set(pairs.CONTROLS))
        self.assertTrue(all(not q["usable"] and not q["hit"] for q in check.values()))
        active = pairs.controls(scene(31),pairs.offsets(31,30))
        self.assertEqual(set(active),{"jpeg"})
        self.assertTrue(active["jpeg"]["hit"])

    def test_matrix_matches_direct_even_on_block_boundary(self):
        sequence = [scene(40),scene(41)[::-1],scene(44,3),scene(42,1),scene(40),np.zeros_like(scene())]
        grids = [pairs.offsets(len(f),30) for f in sequence]
        views = [pairs.small(x) for x in sequence]
        clips,owners,rows,matrices = [],[],[],[]
        for i,(pictures,grid) in enumerate(zip(views,grids)):
            start,code = pairs.signatures(pictures,grid)
            matrices.append(code)
            rows.extend(start)
            owners += [i]*len(start)
            clips.append(dict(key=i,mode=pairs.MODE[i%5],used=len(start),windows=len(grid)))
        base = pairs.base_tables(clips)
        expected = Counter()
        for i,j in combinations(range(len(clips)),2):
            for t in grids[i]:
                for s in grids[j]:
                    x = pairs.check_window(sequence[i][t],sequence[j][s])
                    if x["hit"]:
                        expected[i,j]+=1
        from unittest.mock import patch
        with patch.object(pairs,"BATCH",3):
            found = pairs.near(clips,views,grids,np.array(owners),np.array(rows),np.vstack(matrices),
                               base,lambda i:sequence[i])
        self.assertEqual({k:q["alignments"] for k,q in found.items()},expected)
        self.assertEqual(sum(x["positive"] for x in base.values()),sum(expected.values()))
        self.assertEqual(sum(x["observed"] for x in base.values()),10)
        self.assertIn((0,4),found)
        self.assertNotIn((1,4),found)



class TestPairReport(unittest.TestCase):
    def sample(self):
        import racket_pack as pack
        records = []
        samples = []
        for i,k in enumerate(pairs.MODE):
            records.append(dict(key=chr(ord("A")+i),mode=k,n=121,distinct=121,fps=30.,windows=31,used=31))
            for c in pairs.CONTROLS:
                samples.append(dict(key=records[-1]["key"],mode=k,task=c,start=10,usable=True,
                                    coarse=1.,error=0,motion=1.,hit=True))
        table = {r["key"]:dict(r) for r in records}
        groups = pairs.base_tables(records)
        case = dict(motion=.87,error=3.5,coarse=.74,start=1,end=2,alignments=2)
        for k in ("coarse","level","positive"):
            groups["prior","test"][k] += 2
        match = pairs.scores(records,samples,groups,{(0,1):pairs.same_frames("abc","dabca")},{(0,1):case})
        pack.verify(match,table)
        return match,table

    def test_paired_count_one_time_and_directional_rows(self):
        import racket_pack as pack
        d,_ = self.sample()
        self.assertEqual(sum(r["flagged"] for r in d["groups"]),1)
        first,second,*rest = list(pack.table(d))
        self.assertEqual(first["matches"],2)
        self.assertEqual(first["peerFrame"],second["frame"])
        self.assertEqual(first["atDecisecond"],second["peerDecisecond"])
        self.assertEqual(len(rest),3)
        self.assertTrue(all(x["peer"] is None and not x["peers"] for x in rest))

    def test_empty_result_and_split_integrity(self):
        import racket_pack as pack
        from copy import deepcopy
        d,m = self.sample()
        clean = pairs.scores(d["clips"],d["checks"],pairs.base_tables(d["clips"]),{},{})
        pack.verify(clean,m)
        self.assertEqual(len(pack.csv_files(clean)["racket-candidates.csv"]),5)
        for field in ("flags","groups","clips","checks"):
            doc = deepcopy(d)
            doc[field].pop()
            with self.assertRaises(ValueError):
                pack.verify(doc,m)
        d["flags"][0]["start"]=31
        with self.assertRaises(ValueError):
            pack.verify(d,m)


if __name__ == "__main__":
    unittest.main()

