import unittest
from types import SimpleNamespace as Row

from watch_pressure import ClockFeed, scaled, trial


class TimedAnalysis:
    """Fixed processing time in seconds for each queue level."""
    fps = 6

    def __init__(self, seconds):
        self.now = 0
        self.seconds = seconds
        self.calls = []
        self.game = Row(events=[])

    def observe(self, t, img, pressure=0):
        self.now += self.seconds[pressure]
        self.calls.append((t, pressure))
        return dict(t=t, state="play", p=[], b=[], map=False, limited=["pose"] if pressure else [])

    def gap(self, t):
        return dict(t=t, state="gap", p=[], b=[], map=False)


def frames(count):
    from PIL import Image
    from io import BytesIO
    data = BytesIO()
    Image.new("RGB", (854,480)).save(data, format="JPEG")
    return [data.getvalue()]*count


class Pressure(unittest.TestCase):
    def run_case(self, adaptive, times=(.225, .177, .108), speed=1):
        app = TimedAnalysis(times)
        q = trial(frames(120), app, adaptive, speed, clock=lambda: app.now)
        self.assertEqual([f["t"] for f in q["frames"]], [round(i/6,4) for i in range(120)])
        self.assertEqual(len(app.calls), 120-q["stream"]["gaps"])
        return q

    def test_no_lookahead_until_enough_pictures_arrive(self):
        feed = ClockFeed(frames(120), 6, 1)
        read = iter(feed)
        self.assertEqual(next(read)[0], 0)
        self.assertEqual(feed.sent, 1)
        feed.finish(.50)
        self.assertEqual(next(read)[0], .1667)
        self.assertEqual(feed.sent, 4)
        self.assertAlmostEqual(feed.now, .50)

    def test_overload_and_recovery(self):
        base, adaptive = (self.run_case(b) for b in (False, True))
        self.assertGreater(base["stream"]["gaps"], 0)
        self.assertEqual(adaptive["stream"]["gaps"], 0)
        self.assertGreater(adaptive["reduced"], 0)
        self.assertLess(adaptive["lag95"], base["lag95"])
        for b in (False,True):
            easy = self.run_case(b, (.025, .008, .005), speed=2)
            self.assertEqual(easy["reduced"], 0)
            self.assertEqual(easy["stream"]["gaps"], 0)

    def test_never_normalize_a_gap_into_a_ball_sighting(self):
        f = dict(state="gap",t=1,scene=2,map=False,b=[],p=[])
        self.assertEqual(scaled(f), f)
        f = dict(f, state="play", b=[427,240,.64,"joint",30,42],
                 p=[[5,"H","player",0,0,427,240,35,15]])
        g = scaled(f)
        self.assertEqual(g["b"], [640,360,.64,"joint",30,42])
        self.assertEqual(g["p"][0][3:], [0,0,640,360,35,15])
        self.assertEqual(f["p"][0][5],427)
