"""The released counts can be checked without loading any model or data source."""
from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

import results_check as rc


class AggregateChecks(unittest.TestCase):
    def test_different_denominators_do_not_disappear(self):
        rows=rc.combined([("X",1,2,4),("Y",0,5,0),("X",3,3,6),("Z",1,1,1)])
        v=rc.summary(rows,"detection")
        self.assertEqual((v["hit"],v["reported"],v["target"],v["valid"],v["units"]),(5,11,11,2,3))
        self.assertAlmostEqual(v["conditional"],5/11)
        self.assertEqual(v["median"],.7)
        self.assertEqual(v["withoutHigh"],1)
        self.assertEqual(v["withoutLow"],.4)
        self.assertIsNone(v["coverage"])
        with self.assertRaises(ValueError):
            rc.summary(rows,"decision")

    def test_abstain_and_one_game(self):
        one=rc.summary(rc.combined([("a",0,0,5)]),"decision")
        self.assertEqual(one["coverage"],0)
        self.assertIsNone(one["conditional"])
        self.assertEqual(one["ratio"],0)
        self.assertIsNone(one["withoutLow"])
        two=rc.summary(rc.combined([("a",4,5,8)]),"candidate")
        self.assertEqual((two["conditional"],two["ratio"]),(.8,.5))
        with self.assertRaises(ValueError):
            rc.summary(rc.combined([("a",3,2,8)]),"decision")
        with self.assertRaises(ValueError):
            rc.summary([],"detection")

    def test_neither_test_club_can_appear_in_fit_or_threshold_data(self):
        clubs={"a":{"1","2"},"b":{"2","3"},"c":{"4","1"},"d":{"3","4"},"e":{"3","5"}}
        eligible=rc.eligible_games("a",clubs)
        self.assertEqual(eligible,{"d","e"})
        rc.partition("e","d",eligible)
        for split in (("b","d"),("d e","e"),("d",""),("e c","d")):
            with self.subTest(split=split),self.assertRaises(ValueError):
                rc.partition(*split,eligible)

    def test_coverage_keeps_abstained_opportunities_and_adjustments(self):
        match=dict(tp="7",fp="5",correctAdjust="6",wrongAdjust="2",answered="20",opportunities="40")
        row=dict(tp="5",fp="1",met="6",heldCorrect="2",heldFalse="4",answered="14",equal="11")
        self.assertEqual(rc.cover_counts(row,match),(11,14,40))
        for name in row:
            with self.subTest(name=name),self.assertRaises(ValueError):
                rc.cover_counts({**row,name:str(int(row[name])+1)},match)

    def test_clock_correction_never_replaces_calls_or_hides_lost_matches(self):
        before=dict(hit="6",calls="10",target="12")
        half=dict(completed="12",date="2019-12-18",source="a")
        current=dict(hit="7",gain="3",loss="2",shared="4",target="12",calls="10",
                     date="2019-12-18",source="a")
        self.assertEqual(rc.pass_clock_counts(current,before,half),(7,10,12))
        for key in current:
            with self.subTest(key=key),self.assertRaises(ValueError):
                rc.pass_clock_counts({**current,key:"0"},before,half)

    def test_conflicting_result_columns(self):
        row={"tp":"4","pred":"5","ref":"7","fn":"3","fp":"1","recall":"0.5714286","precision":"0.8"}
        self.assertEqual(rc.rates(row,""),(4,5,7))
        for bad in (dict(fn="2"),dict(fp=""),dict(recall="0"),dict(tp="-1"),dict(ref="1"),dict(pred="4.99")):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    rc.rates({**row,**bad},"")

    def test_unlisted_duplicate_header_or_missing_cell(self):
        with tempfile.TemporaryDirectory()as root:
            p=Path(root)
            folder=p/"csv"
            folder.mkdir()
            table=folder/"sample.csv"
            data={"files":{table.name:1}}
            table.write_text("team,n\nhome,3\n",encoding="utf-8-sig")
            self.assertEqual(rc.check_export(p,data),1)
            for text in ["team,n\nhome\n","team,n\nhome,3,3\n","n,n\n1,2\n","team,n\nhome,3\naway,2\n"]:
                table.write_text(text,encoding="utf-8-sig")
                with self.assertRaises(ValueError):
                    rc.check_export(p,data)
            with self.assertRaises(ValueError):
                rc.check_export(p,dict(files={}))

    def test_jersey_hint_does_not_inflate_the_distinct_player_count(self):
        read=dict(right=4,wrong=1,total=7,unlinked=1,mixed=0,unlabeled=1,rightTall=2,
                  reached=3,rightTracks=2)
        counts=rc.flatten_counts(dict(numbers=7,seen=6,linked=5,tracks=9,height=4,
                                      hint=dict(read,withSide=3),single=read))
        rc.check_jersey(counts)
        for bad in [dict(hint_total=4),dict(hint_withSide=5),dict(single_reached=5),
                    dict(linked=2),dict(height=7),dict(hint_rightTracks=1),dict(hint_unlabeled=2)]:
            with self.subTest(bad=bad),self.assertRaises(ValueError):
                rc.check_jersey({**counts,**bad})

    def test_restart_controls_keep_non_restart_edits_and_clip_boundaries(self):
        events=[dict(action=k,shown="1",split="test",anchor=t) for k,t in
                (("Kick-off","0.0"),("Corner","6.000"),("Clearance","7.000"),("Goal","29.963"))]
        d=rc.video_controls(events,["standard","detail","fallback"])
        self.assertEqual(d["all","standard","total",500]["n"],2)
        self.assertEqual(d["test","standard","total",500]["sham"],1)
        self.assertEqual(d["all","detail","clear",500]["sham"],1)
        self.assertEqual(d["all","detail","other",500]["n"],1)
        self.assertEqual(d["all","standard","start",500]["clock"],4)
        self.assertEqual(d["all","detail","start",500]["clock"],6)
        self.assertEqual(d["all","detail","total",2000]["examined"],600)
        self.assertEqual(d["all","standard","other",5000],d["all","fallback","other",5000])
        with self.assertRaises(ValueError):
            rc.video_controls([{**events[0],"shown":"0"}],["standard"])

    def test_group_keys_are_not_interchangeable(self):
        items=[{"clip":"A","game":"1"},{"clip":"A","game":"2"}]
        rc.ensure_unique(items,["game","clip"],"test")
        with self.assertRaises(ValueError):
            rc.ensure_unique(items,["clip"],"test")
        with self.assertRaises(ValueError):
            rc.ensure_unique([{"clip":""}],["clip"],"test")


if __name__=="__main__":
    unittest.main()

