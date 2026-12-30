"""Boundary cases for the review clock. These records never enter the match study."""
from __future__ import annotations

from types import SimpleNamespace
import unittest

import gs_identity as study
from results_check import check_link_times


def sequence(lost=(), swapped=(), changes=()):
    timeline = []
    for t in range(9):
        actor = {"id":23, "jersey":7}
        box = [90 if t not in swapped else 91, "H", "player", 3, 6, 100, 305]
        frame = dict(t=t, scene=1 if t not in changes else 2,
                     state="play", p=[] if t in lost else [box])
        timeline.append(SimpleNamespace(observed=frame, athletes=[actor], pairs={} if t in lost else {23:box}))
    return timeline


def hint(times,number=7):
    return dict(track=90,scene=1,no=number,times=times)


def record(film,hints,t=5.34):
    return study.evidence([r.observed for r in film],hints,t)


def score(film,hints,visible=True,t=5.34,review=None):
    if review is None:
        review, = study.review([record(film,hints,t)])
    original = dict(rightTracks=1,reached=1,right=1,total=len(hints))
    return study.grade(film,hints,review,{23} if visible else set(),t,original)[0]


class JerseyClock(unittest.TestCase):
    def test_live_and_review_filters_obey_the_last_vote_exactly(self):
        frames = sequence()
        hints = [hint([1,2,3])]
        cuts = [2.999,3.0,3.001]
        answers = study.review([record(frames,hints,t) for t in cuts])
        self.assertEqual([q[-1]["shown"] for q in answers],[[],[0],[0]])
        earlier = score(frames,hints,t=cuts[0],review=answers[0])
        self.assertEqual((earlier["retrospective"],earlier["timely"],earlier["stable"]),(1,0,0))
        self.assertEqual(score(frames,hints,t=3,review=answers[1])["stable"],1)
        with self.assertRaises(ValueError):
            score(frames,hints,t=cuts[0],review=answers[2])

    def test_no_reconnection_from_an_earlier_gap_or_new_track(self):
        clips = [sequence(lost=[4]),sequence(swapped=[4]),sequence(changes=[4]),
                 sequence(lost=[5]),sequence(lost=[6])]
        hints = [hint([1,2,3])]
        responses = study.review([record(f,hints) for f in clips])
        metrics = [score(f,hints,review=x) for f,x in zip(clips,responses,strict=True)]
        self.assertEqual([m["attached"] for m in metrics],[1,1,1,0,1])
        self.assertEqual([m["stable"] for m in metrics],[0,0,0,0,1])

    def test_later_success_cannot_fix_an_early_error_before_the_anchor(self):
        frames = sequence()
        hints = [hint([0,1,2],6),hint([6,7,8])]
        m = score(frames,hints)
        self.assertEqual([m[k] for k in ("first","recovered","timely","byEvent","sec5","sec10")],
                         [0,1,0,0,0,1])

    def test_out_of_view_player_still_counts_at_clip_level(self):
        m = score(sequence(),[hint([1,2,3])],visible=False)
        self.assertEqual([m[k] for k in ("sec5","byEvent","present","timely","attached","stable")],
                         [1,1,0,0,0,0])

    def test_duplicate_success_cannot_be_counted_as_an_extra_player(self):
        a=dict(stable={8,7},end={8,7,6})
        b=dict(stable={8,5},end={8,7,5})
        self.assertEqual(study.pair(a,b),dict(sharedEnd=2,sharedStable=1))
        row=dict(numbers=4,hint_wrong=0,hint_rightTracks=3,clock_sharedStable=1,clock_sharedEnd=2,
                 clock_first=3,clock_recovered=0,clock_present=3,clock_retrospective=2,
                 clock_attached=2,clock_stable=2,clock_timely=2,clock_byEvent=2,
                 clock_sec2=1,clock_sec5=2,clock_sec10=2,clock_sec20=3,clock_sec30=3)
        check_link_times({"standard":row,"detail":row},5)
        for key in ("clock_sharedStable","clock_sharedEnd","clock_stable","clock_present","clock_byEvent",
                    "clock_sec2","clock_sec30","clock_recovered","clock_attached"):
            with self.subTest(key=key),self.assertRaises(ValueError):
                check_link_times({"standard":row,"detail":{**row,key:row[key]+2}},5)


if __name__=="__main__":
    unittest.main()

