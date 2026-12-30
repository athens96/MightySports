"""Synthetic edge cases only. No real match result in this file."""
from __future__ import annotations
from copy import deepcopy
import unittest

from common import HERE
import gs_match as match
import gs_score as score
import gs_overlap as overlap
import gs_source as src


def frame(index=0,n=10):
    label=dict(camera=True,objects=[])
    out=dict(state="play",map=True,p=[],b=[100,200,.75,"joint"],scene=5)
    for j in range(n):
        team=j<n//2
        x,y=30+60*j,400
        xy=[j*3,50]
        label["objects"].append(dict(role="player",id=j,side="left" if team else "right",
                                    point=xy,box=[x*1.5,y*1.5,30,180]))
        out["p"].append([j+1,"A" if team else "H","player",x,y,x+20,y+120,*xy])
    label["objects"].append(dict(role="ball",id=n,box=[144,294,12,12]))
    return label,out


def compile_rows(entries,hz=None):
    pairs=[match.pair(k,*t) for k,t in enumerate(entries)]
    lookup,votes=match.directions(pairs)
    return score.evaluate(pairs,lookup,hz)[0]


def counts(label,out):
    return compile_rows([(label,out)])["counts"]


class Broadcast(unittest.TestCase):
    def test_image_and_clock(self):
        self.assertEqual(len(src.ticks(6)),180)
        self.assertEqual(len(src.ticks(10)),300)
        self.assertEqual(len(set(i for i,t in src.ticks(6)) & set(j for j,u in src.ticks(10))),90)
        for hz in (6,10):
            self.assertTrue(all(-.0001<=t-i/25<.04 for i,t in src.ticks(hz)))
        a=dict(rows=[[0,"jpeg","bgr",{}]])
        self.assertEqual(match.same_inputs(a,a),{0})
        b=deepcopy(a)
        b["rows"][0][2]="bgr2"
        with self.assertRaises(ValueError):
            match.same_inputs(a,b)

    def test_swapped_sides_correct_once_per_clip(self):
        a=frame()
        b=frame()
        for p in b[1]["p"]:
            p[1]={"A":"H","H":"A"}[p[1]]
        c=compile_rows([a,b,b])["counts"]
        self.assertEqual((c["team"],c["votes"],c["side2"],c["both5"],c["withBall"]),(20,30,20,2,2))
        self.assertEqual((c["any8Ref"],c["withBallRef"],c["mapped"]),(0,3,3))

    def test_missing_team_does_not_remove_actor(self):
        a,b=frame()
        b["p"][0][1]="?"
        c=counts(a,b)
        self.assertEqual((c["linked"],c["within2"],c["votes"],c["team"],c["both5"]),(10,10,9,9,0))
        self.assertEqual((c["any5"],c["withBallRef"],c["withBall"]),(1,1,0))

    def test_keeper_and_referee(self):
        a,b=frame()
        a["objects"][0]["role"]="goalkeeper"
        b["p"][0][2]="keeper"
        b["p"][0][1]="?"
        b["p"][1][2]="ref"
        c=counts(a,b)
        self.assertEqual((c["keeperRef"],c["keeperPred"],c["keeper"]),(1,1,1))
        self.assertEqual((c["actors"],c["estimates"],c["linked"],c["team"]),(10,9,9,8))

    def test_missing_pitch_is_not_a_miss_on_screen(self):
        a,b=frame()
        a["objects"][0]["point"]=None
        a["objects"][1]["point"]=[0.,68.]
        a["objects"][2]["point"]=[-1e-6,0.]
        c=counts(a,b)
        self.assertEqual((c["pitch"],c["found"],c["xy"],c["within5"],c["linked"]),(8,8,8,7,10))
        a["camera"]=False
        c=counts(a,b)
        self.assertEqual((c["pitch"],c["xy"],c["linked"],c["withBallRef"]),(0,0,10,0))

    def test_no_reference_and_no_detection(self):
        a,b=frame(n=0)
        self.assertEqual(counts(a,b)["actors"],0)
        a,b=frame()
        b.update(state="close",map=False,p=[],b=[])
        c=counts(a,b)
        self.assertEqual((c["actors"],c["linked"],c["pitch"],c["ball"],c["ballHit"]),(10,0,10,1,0))
        self.assertEqual((c["play"],c["samples"],c["withBallRef"]),(0,1,1))

    def test_metres_and_duplicate(self):
        a,b=frame()
        for player,v in zip(b["p"],(1,2,5,5.01)):
            player[7]+=v
        b["p"][4]=b["p"][4][:7]
        b["p"].append([91,*b["p"][0][1:]])
        c=counts(a,b)
        self.assertEqual((c["estimates"],c["linked"],c["xy"]),(11,10,9))
        self.assertEqual((c["within1"],c["within2"],c["within5"]),(6,7,8))

    def test_singular_and_missing_ball(self):
        a,b=frame()
        b["b"][0]=109
        c=counts(a,b)
        self.assertEqual((c["ballHit"],c["ball5"],c["ball"],c["direct"]),(0,1,1,1))
        b["b"][0]=104
        b["b"][3]="flow"
        c=counts(a,b)
        self.assertEqual((c["auxHit"],c["ballHit"],c["withBall"]),(1,1,1))
        a["objects"].append(a["objects"][-1].copy())
        c=counts(a,b)
        self.assertEqual((c["ball"],c["multiBall"],c["multiGiven"],c["withBallRef"]),(0,1,1,0))
        a["objects"]=a["objects"][:-2]
        c=counts(a,b)
        self.assertEqual((c["ball"],c["noBall"],c["noBallGiven"]),(0,1,1))

    def test_identity_lost_at_scene_cut(self):
        entries=[frame() for _ in range(7)]
        entries[-1][1]["scene"]+=1
        data=compile_rows(entries,6)
        c=data["counts"]
        self.assertEqual((c["linked"],c["ident"],c["outputIDs"]),(70,60,20))
        w=data["windows"]["1"]
        self.assertEqual((w["eligible"],w["switched"],w["continuous"]),(10,10,0))

    def test_one_to_one_and_valid_tie_breaks(self):
        a,b=frame(n=2)
        a["objects"][1]["box"][0]=a["objects"][0]["box"][0]+15
        b["p"][1][3:7]=b["p"][0][3:7]
        b["p"][0][3]+=10
        b["p"][0][5]+=10
        r=match.pair(0,a,b)
        self.assertEqual((r.pairs[0][0],r.pairs[1][0]),(2,1))

    def test_repeated_contents_do_not_entail_time_overlap(self):
        doc=lambda split,half,frames:dict(split=split,meta=dict(game_id="g",game_time_start=half+" - 1:00",
                                         clip_start="60000",clip_stop="90000"),frames=frames)
        d=overlap.reuse([("1",doc("train","1",["a","a","c"])),("2",doc("test","2",["c","d"]))])
        self.assertEqual((d["frames"],d["unique"],d["sharedBetweenSets"],d["differentSets"]),(5,3,1,1))
        self.assertEqual(d["timeOverlaps"],[])


if __name__=="__main__":
    unittest.main()

