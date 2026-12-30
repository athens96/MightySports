"""Local share timing without a screen, weights or a running server."""
import unittest

from watch_share import Receiver, distribution


class ShareTests(unittest.TestCase):
    @staticmethod
    def snapshot(after, rows, phase="running", **kw):
        return dict(phase=phase, error="", total=after+len(rows), after=after,
                    record=dict(complete=phase=="done", fps=4, settings=dict(start=0),
                                frames=[dict(t=t,state=s) for t,s in rows],events=[],**kw))

    def test_lag_uses_the_latest_playable_sample_and_includes_stalls(self):
        received=[]
        r=Receiver(lambda doc: received.append(len(doc["frames"])))
        r.read(self.snapshot(0,[]),.01)
        r.read(self.snapshot(0,[(0,"play"),(.25,"gap")]),.4)
        r.read(self.snapshot(2,[]),.72)
        r.read(self.snapshot(2,[(.5,"play"),(.75,"play")]),.86)
        r.read(self.snapshot(4,[],phase="done",finish=.7),1.4)
        self.assertEqual(received,[2,4,4])
        self.assertTrue(r.doc["complete"])
        self.assertEqual(r.doc["finish"],.7)
        self.assertEqual(r.latest,[.15,.47,.11])
        self.assertEqual(r.usable,[.4,.72,.11])
        self.assertEqual(r.first,.4)
        self.assertEqual(r.gaps,1)
        self.assertEqual(distribution(r.usable),dict(n=3,p50=.4,p95=.72,p99=.72,maximum=.72))

    def test_never_borrows_a_future_image_or_repeats_a_batch(self):
        for after,rows in [(0,[(0,"play"),(.25,"play")]), (1,[(.25,"play")]),(0,[(.07,"play")])]:
            with self.assertRaises(ValueError):
                Receiver(lambda _:None).read(self.snapshot(after,rows),.1)
        self.assertEqual(distribution([]),dict(n=0))

    def test_final_snapshot_has_to_match_the_saved_frames(self):
        r=Receiver(lambda _:None)
        r.read(self.snapshot(0,[(0,"play")],phase="done"),.6)
        self.assertTrue(r.complete(r.doc))
        self.assertFalse(r.complete({**r.doc,"frames":[dict(t=0,state="gap")]}))
        self.assertFalse(r.complete({**r.doc,"complete":False}))
        with self.assertRaises(RuntimeError):
            Receiver(lambda _:None).read(self.snapshot(0,[],phase="failed"),.7)
