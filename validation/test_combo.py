"""Behavioral checks for the return inspector and the follow-up evaluation."""
from __future__ import annotations

from collections import Counter
from copy import deepcopy
import csv
from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np

from common import HERE, file_hash, load
import combo_detail
from remap import Shared
import score_combinations as combos
import score_controls
import trial_infer
import trial_score


def make_pass(index, player, receiver, start, end, *, first=(1., 2.), last=(4., 2.)):
    return {"id": index, "previous": index - 1, "scene": 1, "side": "H", "type": "pass",
            "track": player, "other": receiver, "from": start, "t": end, "known": end + .1,
            "a": first, "b": last}


def counts(rows):
    return Counter(name for name, indices, n in combos.windows(rows))


class ReturnPass(unittest.TestCase):
    def setUp(self):
        self.sequence = [make_pass(1, 12, 7, 1, 2), make_pass(2, 7, 12, 2.6, 4),
                         make_pass(3, 12, 7, 4, 5.1), make_pass(4, 7, 99, 6, 7)]

    def test_overlaps_with_one_touch(self):
        self.assertEqual(counts(self.sequence), Counter(two=3,three=2,four=1,clear=2,**{"return":2}))
        self.assertEqual(counts(self.sequence[:1]), Counter())

    def test_no_bridging_between_possessions(self):
        for changes in ({"previous": None}, {"scene":2}, {"side":"A"}, {"track": 8}, {"from":1.9}, {"t":7.1}):
            with self.subTest(changes=changes):
                self.assertEqual(counts([self.sequence[0],{**self.sequence[1], **changes}]),Counter())

    def test_duration_and_distance_limits(self):
        x,y=self.sequence[:2]
        z={**y,"t":6,"from":3.8,"b":(3.,2.)}
        self.assertEqual(counts([x,z]),Counter({"two":1,"return":1}))
        for changes in ({"from":3.81}, {"t":6.01}, {"b":(2.99,2.)}, {"b":None}, {"other": 13}):
            with self.subTest(changes=changes):
                self.assertEqual(counts([x,{**z,**changes}]),Counter(two=1))
        self.assertEqual(counts([x,dict(z,t=7),make_pass(3,12,17,7,11.1)]),Counter(two=2))

    def test_real_time_is_restricted_to_the_leading_return(self):
        result=combos.score(self.sequence,4,{"events":self.sequence},
                            [{"passes":[1,2,3,4],"kind":"oneTwo","live":True}])
        both=result["bins"]["return"]
        self.assertEqual([both[k] for k in ("matched","ordered","together","leading","named","live")],
                         [2,2,2,1,1,1])
        result=combos.score(self.sequence,4,{"events":self.sequence},
                            [{"passes":[1,2,3],"kind":"oneTwo","live":False}])
        self.assertEqual(result["bins"]["return"]["live"],0)
        self.assertEqual(result["bins"]["return"]["named"],1)
        with self.assertRaises(ValueError):
            combos.score(self.sequence,4,{"events":self.sequence},
                         [{"passes":[1,2],"kind":"oneTwo","live":True},
                          {"passes":[2,3],"kind":"oneTwo","live":True}])

    def test_two_matches_can_lose_the_card(self):
        x,y=self.sequence[:2]
        other={"id":18,"type":"turnover"}
        r=combos.score([x,y],2,{"events":[x,other,y]},[])
        self.assertEqual((r["returns"][0]["matched"],r["returns"][0]["ordered"]),(True,False))
        r=combos.score([x,y],2,{"events":[x,y]},[{"passes":[1],"kind":"other"},{"passes":[2],"kind":"other"}])
        self.assertTrue(r["returns"][0]["ordered"])
        self.assertFalse(r["returns"][0]["together"])
        self.assertIsNone(r["returns"][0]["delay"])

    def test_app_clock_requires_both_ends(self):
        x,y=self.sequence[:2]
        r=combos.score([x,y],2,{"events":[{**x,"t":2.6001},{**y,"from":3.2}]},[])
        self.assertFalse(r["returns"][0]["first"])
        self.assertTrue(r["returns"][0]["last"])
        self.assertFalse(r["returns"][0]["matched"])
        with self.assertRaises(ValueError):
            combo_detail.event({**x,"known":1.9},{})

    def test_csv_times_preserve_absence_and_zero(self):
        entry=dict(id=1,firstApp=combo_detail.event(self.sequence[0],{1:(0,0)}),lastApp=None)
        row,=combo_detail.csv_rows({"group":dict(returns=[entry])})
        self.assertEqual(row["firstApp_card"],0)
        self.assertEqual(row["firstApp_order"],0)
        self.assertNotIn("lastApp_start",row)


class FollowUp(unittest.TestCase):
    def test_seals_without_the_archive(self):
        meta=load(HERE/"trial_seal.json")
        with patch.object(trial_score,"names",return_value=list(meta["lengths"])):
            x,rows,notes=trial_score.verify()
        self.assertEqual(file_hash(HERE/"trial_seal.json"),trial_infer.SEAL)
        self.assertEqual(len(notes),15)
        self.assertEqual(sum(map(len,rows)),82)
        self.assertEqual(len({n["fixture"]for n in notes}),4)
        old=load(HERE/"review_seal.json")
        videos=lambda o:{k.rsplit("_c",1)[0]for k in o["lengths"]}
        self.assertTrue(videos(x).isdisjoint(videos(old)))
        self.assertGreater(x["utc"],load(HERE/"trial_protocol.json")["when"])

    def test_frame_cache_has_no_track_state(self):
        class Detector:
            kind="football"
            specialist=True
            calls=0
            def people(self,img):
                self.calls+=1
                return [[1,2]],[]
        det=Detector()
        memory={}
        a=Shared(det,"standard",memory)
        b=Shared(det,"detail",memory)
        img=np.zeros((720,1280,3),dtype="u1")
        with self.assertRaises(ValueError):
            a.people(img)
        a.idx=b.idx=1
        a.people(img)[0][0][0]=5
        self.assertEqual(b.people(img)[0][0][0],1)
        self.assertEqual(det.calls,1)
        a.idx=2
        a.people(img)
        self.assertEqual(det.calls,2)
        self.assertNotEqual(a.interval,b.interval)
        with self.assertRaises(ValueError):
            b.people(img[:360])

    def test_label_adapter_cannot_retrieve_an_image(self):
        with self.assertRaises(ValueError):
            trial_score.Labels(None).getmember("val/x/img1/001.jpg")
        with self.assertRaises(ValueError):
            trial_score.Labels(None).getmember("train/x/gt/gt.txt")

    def test_paired_reference_is_unique_by_clip(self):
        def case(name,a,b):
            return dict(cell=name,clips=[dict(reviewed=[dict(clip=i,start=1,match=m)]) for i,m in enumerate([a,b])],
                        fixtures={str(i):dict(counts=dict(linked=int(m is not None)))for i,m in enumerate([a,b])})
        r=score_controls.paired(case("a",0,None),case("b",None,0),2)
        self.assertEqual([r[k] for k in ("first","second","shared","neither","more","fewer")],[1,1,0,0,1,1])


if __name__=="__main__":
    unittest.main()
