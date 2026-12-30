import unittest
from watch_score import classify, samples


class ScoreTests(unittest.TestCase):
    def test_check_not_counted_and_initial_score_not_mistaken_for_a_goal(self):
        initial = dict(type="score", t=0, known=2, score=[0,1])
        guess = dict(type="check", t=3, known=4, score=[1,1])
        self.assertEqual(classify([initial, guess], (0, 1), 5), dict(missing=1))
        self.assertEqual(classify([guess], (0,1), 5), dict(uninitialised=1))

    def test_only_elapsed_time_at_confirmation_counts(self):
        start = [dict(type="score", t=0, known=2, score=[0,1])]
        goal = dict(type="goal", t=5.1, known=5.6, score=[1,1], side="H")
        self.assertEqual(classify(start+[goal], (0,1), 5), dict(delay=0.6))
        for more in ([goal,goal],[dict(goal,t=4.4)],[dict(goal,side="A")],[dict(goal,score=[1,2])]):
            self.assertEqual(classify(start+more, (0,1),5), dict(unexpected=1))

    def test_only_previous_video_state_is_used(self):
        rows = [(1.0,"first"),(1.1667,"second"),(2,"last")]
        data = [dict(t=0,state="skip"),dict(t=1.05,state="play"),dict(t=1.2667,state="close")]
        self.assertEqual(list(samples(rows,data)), [(1.0,"first","skip"),(1.1667,"second","play"),(2,"last","close")])
