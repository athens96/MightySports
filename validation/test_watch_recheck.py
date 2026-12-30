"""Compare a run with the same source interval, including dropped samples."""

from unittest import TestCase

from watch_recheck import same_source, sample


class Recheck(TestCase):
    def test_only_end_time_may_differ(self):
        full = {
            "video": "input",
            "fps": 10,
            "start": 0,
            "end": 40,
            "config": {"mode": "detail"},
        }
        replay = {**full, "end": 20}
        same_source(full, replay)
        for changes in (
            {"start": 1},
            {"fps": 6},
            {"config": {"mode": "standard"}},
            {"video": "other"},
            {"end": 50},
        ):
            with self.assertRaises(ValueError):
                same_source(full, {**replay, **changes})

    def test_latency_includes_delivery_crossing_the_requested_boundary(self):
        f = [
            {"t": i / 10, "state": s}
            for i, s in enumerate(["play", "gap", "gap", "play", "play", "gap", "play"])
        ]
        f[3]["limited"] = ["pose", "zoom"]
        trace = [
            {"size": 2, "at": 0.1, "wall": 0.4},
            {"size": 5, "at": 0.4, "wall": 0.7},
            {"size": 7, "at": 0.6, "wall": 1.0},
        ]
        out = sample(f, trace, 10, 6)
        self.assertEqual(out["frames"], 6)
        self.assertEqual(out["gaps"], 3)
        self.assertEqual(out["maxGapSeconds"], 0.2)
        self.assertEqual(out["intervals"], 2)
        self.assertEqual(out["limited"], 1)
        self.assertEqual(out["age"]["n"], 3)
        self.assertEqual(out["age"]["p50"], 0.4)
        self.assertEqual(out["age"]["max"], 0.4)
        with self.assertRaises(ValueError):
            sample(f, trace[:-1], 10, 6)
        with self.assertRaises(ValueError):
            sample(f, [dict(trace[0], at=0.2), *trace[1:]], 10, 6)

    def test_count_only_observed_samples_for_delay(self):
        f = [{"t": i / 10, "state": "gap" if i in [1, 2] else "play"} for i in range(4)]
        trace = [
            {"size": 3, "at": 0.2, "wall": 0.5},
            {"size": 4, "at": 0.3, "wall": 0.6},
        ]
        out = sample(f, trace, 10, 4)
        self.assertEqual(out["age"], {"n": 2, "p50": 0.3, "p95": 0.5, "max": 0.5})
        f[-1]["t"] = 0.9
        with self.assertRaises(ValueError):
            sample(f, trace, 10, 4)
