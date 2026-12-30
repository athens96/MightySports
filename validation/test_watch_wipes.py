"""Only the labelled TACDEC intervals may count as live or replay."""
import unittest

from watch_wipe_score import compare_clip


def case():
    labels = {"n": 300, "events":[
        {"kind":"live","start":26,"end":51,"partial":False},
        {"kind":"replay","start":101,"end":150,"partial":True}
    ]}
    before = {"visible":[5,6,7,23,24,25,49],"speech":[5,23,49],"desk":[5,23,49]}
    after = {"visible":[5,6,7,26,27],"speech":[5,26],"desk":[5,26]}
    result = {"fps":6,"frames":72,"before":before,"after":after,"blocked":[23,24,25]}
    return result,labels


class WipeScoring(unittest.TestCase):
    def test_counts_word_already_on_screen_separately_from_new_speech(self):
        scores = compare_clip(*case())
        self.assertEqual(scores["live"]["frames"],7)
        self.assertEqual(scores["live"]["visible"],2)
        self.assertEqual(scores["live"]["speech"],0)
        self.assertEqual(scores["replay"]["lost_visible"],2)
        self.assertEqual(scores["replay"]["lost_speech"],0)
        self.assertEqual(scores["replay"]["new_speech"],1)
        self.assertEqual(scores["unlabelled"]["lost_speech"],2)
        self.assertEqual(scores["unlabelled"]["ranges"],0)
        self.assertEqual(scores["replay"]["blocked"],2)

    def test_reject_missing_clips_invalid_ticks_and_double_counting(self):
        for field,value in [("frames",71),("blocked",[1,1]),("blocked",[72]),("fps",8)]:
            run,labels=case()
            with self.assertRaises(ValueError):
                compare_clip({**run,field:value},labels)
        run,labels=case()
        labels["events"][1]["start"]=51
        with self.assertRaises(ValueError):
            compare_clip(run,labels)
