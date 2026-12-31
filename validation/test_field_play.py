"""Unit, time-cutoff and source-control tests for the 25 Hz study."""
import unittest
from unittest.mock import patch
from pathlib import Path
import tempfile

import numpy as np

import common
import clock_follow as follows
import field_clock as clock
import field_metrics as m
import field_play as p
import field_score as s
import follow_pack as fp


class SourceTiming(unittest.TestCase):
    def test_grid_is_held_out_at_both_rates(self):
        for start in (0,1,27,99807):
            t=(start+np.arange(500))/25
            z5,a,_,low,same,_=m.clock_info(t,5)
            z10,_,_,full,both,skipped=m.clock_info(t,10)
            self.assertTrue((~low|full).all())
            self.assertTrue(np.array_equal(same,both))
            self.assertTrue(np.array_equal(same,~full))
            self.assertTrue((a<=np.arange(len(t))).all())
            self.assertEqual(z5['rejected'],0)
            self.assertEqual(z10["missed"],int(skipped.sum()))
            self.assertFalse((skipped&full).any())
            self.assertTrue(z10['border']>=99)

    def test_unsupported_timestamps_fail_early(self):
        for x in ([0,.2,.18],[0,.32,.4],[100.,100.]):
            with self.assertRaises(ValueError):
                p.select(np.array(x),10)
        with self.assertRaises(ValueError):
            p.select(np.arange(15)/25.,9)

    def test_follow_ready_and_wait(self):
        for start in range(12):
            t=(np.arange(701)+start)/25.
            for hz in (5,10):
                c=follows.timeline(t,hz)
                latest=c["latest"]
                bound=c["bound"]
                self.assertTrue((latest["actual"]<=latest["target"]).all())
                self.assertTrue((bound["actual"]==latest["target"]).all())
                self.assertTrue((np.diff(latest["actual"])==0).mean()>.84)
                self.assertEqual(bound["summary"]["waitMS"],440 if hz==5 else 360)
                self.assertLessEqual(latest["summary"]["maxMS"],bound["summary"]["waitMS"])
                self.assertGreater(c["full"]["summary"]["short"],0)
                e=fp.merge_clock([latest["summary"],latest["summary"]])
                self.assertEqual(e["ticks"],2*len(latest["actual"]))
                self.assertEqual(e["short"],e["phases"][0])

    def test_adjusted_clock_still_breaks_cuts(self):
        with tempfile.TemporaryDirectory()as folder:
            outer=Path(folder).resolve()
            root=outer/"nested"/"independent root"
            root.mkdir(parents=True)
            sentinel=outer/"web"/"watch-motion.mjs"
            sentinel.parent.mkdir()
            sentinel.write_text("untouched")
            pitch=p.WEB/"pitch.mjs"
            original=pitch.read_bytes()
            base=clock.modified(root)
            self.assertEqual(clock.controls(base),264)
            self.assertEqual((base/"pitch.mjs").read_bytes(),
                             original.replace(clock.BEFORE.encode(),clock.AFTER.encode()))
            self.assertEqual(pitch.read_bytes(),original)
            self.assertNotIn(clock.AFTER,pitch.read_text())
            for name in ("watch-motion.mjs","watch-map.mjs"):
                copy=root/"web"/name
                self.assertFalse(copy.is_symlink())
                self.assertEqual(copy.read_bytes(),(p.WEB.parents[1]/"web"/name).read_bytes())
            self.assertEqual(list(sentinel.parent.iterdir()),[sentinel])
            self.assertEqual(sentinel.read_text(),"untouched")
            self.assertEqual(list(root.parent.iterdir()),[root])

    def test_transitive_modules_are_copied_and_guarded(self):
        with tempfile.TemporaryDirectory()as folder:
            outer=Path(folder).resolve()
            web=outer/"source"/"soccer-vision"/"web"
            shared=outer/"source"/"web"
            root=outer/"copy"
            web.mkdir(parents=True)
            (shared/"nested").mkdir(parents=True)
            root.mkdir()
            (web/"pitch.mjs").write_text("import '../../web/map.mjs'\n// "+clock.BEFORE)
            (web/"motion.mjs").touch()
            (web/"match.mjs").touch()
            (shared/"map.mjs").write_text("export * from './nested/helper.mjs'")
            helper=shared/"nested"/"helper.mjs"
            helper.write_text("import '../map.mjs'")
            (shared/"unused.mjs").touch()
            with patch.object(p,"WEB",web),patch.object(common,"OUT",outer/"out"):
                clock.modified(root)
                self.assertEqual((root/"web"/"nested"/helper.name).read_bytes(),helper.read_bytes())
                self.assertFalse((root/"web"/"unused.mjs").exists())
                clock.version()
                p.version()
                helper.write_text("export const changed=true")
                for version in (clock.version,p.version):
                    with self.assertRaisesRegex(RuntimeError,"code or model changed"):
                        version()

    def test_staging_refuses_existing_links(self):
        with tempfile.TemporaryDirectory()as folder:
            outer=Path(folder)
            root=outer/"copy"
            root.mkdir()
            (root/"web").symlink_to(outer,target_is_directory=True)
            with self.assertRaisesRegex(ValueError,"fresh temporary root"):
                clock.modified(root)
            self.assertEqual(list(outer.iterdir()),[root])


class PitchPositions(unittest.TestCase):
    def test_distance_bins_and_missingness(self):
        # One reference hidden, one outside, one absent, two valid.
        q=np.array([[[3.,3.],[4.,2.],[0.,2.],[105.1,30.],[np.nan,np.nan]]])
        a=np.array([[[3.5,3.,.5,0],[4.,2.,.49,3],[0.,0.,0,0],[104.,29.,.9,0],[10.,5.,1,1]]])
        b=m.references(q,4)
        z=m.distances(q,b,a)
        item,hist=m.placement(q,b,z,np.ones((1,1),bool))
        score=m.score_placement(item,hist)
        self.assertEqual([item[k]for k in ("shown","reference","covered","weak","stable","outsideInput",
                        "untracked","held","bridged")],[4,3,2,1,1,1,1,1,1])
        self.assertEqual([score[k]for k in ('median','p90','mae')],[0.,.5,.25])
        self.assertEqual(item["at25"],1)
        self.assertEqual(item["at50"],2)

    def test_unchanged_players_remain_same_candidate(self):
        x=np.array([[0.,0.],[.9,0.],[1.15,0.],[3.,2.]])
        xy=np.stack([x]*6)
        xy[1,2,0]=1.14
        xy[2,0,0]=2.5
        xy[3,1:]=np.nan
        xy[4,0,0]=-1
        possible=m.valid(xy)
        possible[5,0]=False
        actual=m.nearest(xy,possible)
        self.assertEqual(actual.tolist(),[1,0,2,0,0,0])
        proposed=np.array([1,3,1,0,0,0])
        q=m.agreement(m.contacts(actual,proposed,np.ones(len(actual),bool)))
        self.assertEqual([q[k]for k in ("tp","ref","pred","other","extra","held")],[1,2,3,1,1,0])

    def test_empty_proximity_has_no_percentage(self):
        q=m.agreement(dict(tp=0,pred=0,ref=0,other=0,n=40))
        self.assertEqual(q["n"],40)
        self.assertIsNone(q["f1"])

    def test_reports_compare_waits_in_milliseconds(self):
        t=np.arange(200)/25
        for hz,limit in [(5,440),(10,360)]:
            q=follows.timeline(t,hz)
            clocks=[fp.merge_clock([row["summary"]])for row in q.values()]
            self.assertEqual([x["waitMS"]for x in clocks],[0,160,320,limit,limit+80,640])
            self.assertEqual([40*v for v in follows.waits(hz)],[q[k]["summary"]["waitMS"]for k in follows.MODES])
            self.assertTrue(all(x["ticks"]==159 for x in clocks))

    def test_lag_does_not_improve_both_clocks(self):
        i=np.arange(100)
        x=np.column_stack([i*.2,np.ones(100)])[:,None]
        signals=np.arange(30,70)
        pts=np.concatenate([x[signals],np.ones((40,1,2))],axis=2)
        g=fp.merge_targets([follows.comparison(pts,x,signals,signals+10,4)])
        self.assertEqual([g['matchedTarget'],g['matchedWall']],[0.,2.])
        self.assertEqual(g['present'],g['observed'])
        self.assertEqual(g['movingBoth'],39)

    def test_stop_and_jump_require_consecutive_points(self):
        x=np.array([[[0.,0.]],[[.2,0.]],[[.4,0.]],[[.6,0.]],[[.8,0.]]])
        p=np.array([[[0.,0.,1.,0.]],[[0.,0.,1.,0.]],[[0.,0.,0.,0.]],[[.6,0.,1.,0.]],[[2.,0.,1.,0.]]])
        ref=m.references(x,4.)
        z=m.movement(x,ref,m.distances(x,ref,p))
        self.assertEqual([z[k]for k in ("adjacent","both","vanished","appeared","frozen","over")],[4,2,1,1,1,1])

    def test_counts_and_interpolation_use_only_sampled_records(self):
        t=np.arange(30)/25.
        clock,a,b,visible,common,missing=m.clock_info(t,5)
        x=np.stack([t,t],axis=-1)[:,None,:]
        raw,comparison=m.standard(x,t,a,b)
        changed=x.copy()
        changed[~visible]+=10
        output=m.standard(changed,t,a,b)
        self.assertTrue(np.array_equal(raw,output[0]))
        self.assertTrue(np.array_equal(comparison,output[1]))
        self.assertAlmostEqual(comparison[1,0,0],.04,places=6)
        self.assertEqual(comparison[-1,0,0],raw[-1,0,0])


if __name__=='__main__':
    unittest.main()
