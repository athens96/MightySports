"""Small fabricated tracking cases. Real clips are processed separately."""
from __future__ import annotations

import unittest

from test_gamestate import frame,compile_rows
import gs_source as src
import gs_match as m
import gs_shots as actions
import gs_readings as digits
import gs_seconds as sec
import wide_tiles as wide


def shot(t,known=None):
    return dict(type="shot",t=t,known=t if known is None else known)


def make_rows():
    rows=[]
    for i,(num,t) in enumerate(src.ticks(6)):
        label,app=frame()
        app["t"]=t
        for q in label["objects"][:-1]:
            q["jersey"]=str(23+q["id"])
        rows.append((label,app))
    return rows


def timeline(rows):
    return [m.pair(i,q,f) for (i,_),(q,f) in zip(src.ticks(6),rows,strict=True)]


def quality(rows):
    counts=compile_rows(rows,6)["counts"]
    return sec.trace(timeline(rows),counts,6)


class EventClock(unittest.TestCase):
    def test_anchor_and_visibility(self):
        h=dict(action_position=127123,clip_start=112000,action_class="Shots on target",game_id="5",visibility="visible")
        d=actions.label(dict(meta=h))
        self.assertEqual((d["kind"],d["anchor"]),("on",15.123))
        h["visibility"]="not shown"
        self.assertIsNone(actions.label(dict(meta=h))["kind"])

    def test_event_time_and_display_time(self):
        z=actions.candidate([shot(14.7,17.5),shot(16.1),shot(18.3)],15,"off")
        self.assertEqual((z["inWindow"],z["occurred"],z["available"],z["inTime"]),(2,-.3,2.5,0))
        self.assertEqual(z["counts"],{"0.5":1,"1":1,"2":2,"3":2})
        self.assertIsNone(actions.candidate([],16.2,"on")["occurred"])

    def test_line_window(self):
        self.assertEqual(actions.candidate([shot(21),shot(25),shot(25.01)],24,"line")["inWindow"],2)
        self.assertEqual(actions.candidate([shot(21)],23,None),dict(output=1))

    def test_episode_lost_ball(self):
        z=make_rows()
        for i,(_,f) in enumerate(z):
            if i%3==2:
                f["b"]=[]
        self.assertEqual(actions.ball_window(timeline(z),15)["streak"],2)


class Intervals(unittest.TestCase):
    def test_fixed_five(self):
        z=make_rows()
        z[10][1]["p"][1][0]=111
        s=quality(z)
        self.assertEqual(s["bins"][1][-1],6)
        w=s["motion"]["1"]["counts"]
        self.assertEqual(w["fiveRef"],174)
        self.assertEqual(w["five"],167)
        self.assertEqual(w["joint"],167)

    def test_motion_without_position_filter(self):
        z=make_rows()
        z[10][1]["p"][0][7]+=3
        w=quality(z)["motion"]["1"]["counts"]
        self.assertEqual((w["mapped"],w["motion1"],w["stable"]),(1740,1738,1733))

    def test_missing_camera_changes_denominator(self):
        z=make_rows()
        z[20][0]["camera"]=False
        w=quality(z)["motion"]["2"]["counts"]
        self.assertEqual((w["frames"],w["fiveRef"],w["joint"],w["ball"]),(168,155,155,168))


class Numbers(unittest.TestCase):
    def test_disjoint_reasons(self):
        x=dict(id=22,jersey="31")
        y=dict(id=23,jersey="31")
        rows={(0,1,2.):x,(0,1,3.):y,(0,1,4.):dict(id=2,jersey=None)}
        match=lambda t,n:digits.join(rows,0,1,t,n)[0]
        self.assertEqual(match([1.,2.,3.],"31"),"unlinked")
        self.assertEqual(match([2.,3.],"31"),"mixed")
        self.assertEqual(match([2.],"31"),"right")
        self.assertEqual(match([4.],"31"),"unlabeled")
        self.assertEqual(match([3.],"32"),"wrong")

    def test_repeats_are_one_reached_person(self):
        rows=make_rows()
        hints=[dict(track=1,scene=5,side="A",times=[0,.5,1.],no="23")]
        counted=digits.adjudicate(timeline(rows),dict(athleteTracks=10,jerseyTracks=10),
                  [[5,1,t,"23"]for t in [0,.5,1.]],hints*2)
        self.assertEqual((counted["single"]["right"],counted["hint"]["right"],counted["hint"]["rightTracks"]),(3,2,1))


class Views(unittest.TestCase):
    def test_edges(self):
        for w,h in ((3840,1906),(4096,1080),(3840,1504)):
            parts=list(wide.regions(w,h,"tiles"))
            self.assertEqual(len(parts),5)
            for (a,b),(x,y,u,v) in parts:
                self.assertTrue(0<=x<=a<b<=x+u<=w)
                self.assertTrue(0<=y<y+v<=h)

    def test_overlap_at_boundary(self):
        a=[20,35,40,80,.8,0]
        b=[21,36,42,81,.7,1]
        c=[17,37,42,81,.65,0]
        self.assertEqual(wide.dedup([a,b,c]),[a,c])


if __name__=="__main__":
    unittest.main()

