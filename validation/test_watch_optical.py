"""Reference geometry tests for the spectator view. No real images required."""
import unittest
from common import HERE
import gs_match
from test_gamestate import frame
import watch_optical


class WatchOpticalTests(unittest.TestCase):
    def test_selected_evidence_at_time_of_the_image(self):
        label, output = frame()
        output["t"] = 1.8
        # Six metre displacement with a perfect screen box.
        output["p"][1][7] += 6
        row = gs_match.pair(1, label, output)
        cue = dict(t=3.4, captured=1.8, at=1.2, scene=5, ball=True, owner=1,
                   pins=[dict(id=2,kind="option"), dict(id=1,kind="owner")])
        stats = watch_optical.evaluate([cue], [row])
        self.assertEqual(stats["cues"], 1)
        self.assertEqual(stats["ball_hit"], 1)
        self.assertEqual(stats["pins"], 2)
        self.assertEqual(stats["pin_team"], 2)
        self.assertEqual(stats["pin_5m"], 1)
        self.assertEqual(stats["owner_box"], 1)
        self.assertEqual(stats["option_5m"], 0)

    def test_exclude_missing_ball_box_from_strict_denominator(self):
        label, output = frame()
        output["t"] = .4
        label["objects"] = [q for q in label["objects"] if q["role"] != "ball"]
        row = gs_match.pair(2, label, output)
        item = dict(t=.5, captured=.4, at=.3, scene=5, ball=True, pins=[dict(id=41)])
        stats = watch_optical.evaluate([item], [row])
        self.assertEqual(stats["ball_drawn"], 1)
        self.assertEqual(stats["ball_compared"], 0)
        self.assertEqual(stats["pin_box"], 0)
        with self.assertRaises(ValueError):
            watch_optical.evaluate([dict(item, scene=6)], [row])
        with self.assertRaises(ValueError):
            watch_optical.evaluate([dict(item, t=.1)], [row])

    def test_pressure_requires_the_true_owner_team_and_a_visible_rival(self):
        label,output=frame()
        output["t"]=1.2
        film=[gs_match.pair(1,label,output)]
        first=dict(t=1.2,owner=5,rival=6,kept=False)
        score=watch_optical.pressure([first],film)
        self.assertEqual(score["close_compared"],1)
        self.assertEqual(score["close_true"],0)
        self.assertEqual(score["screen_total"],0)
        label["objects"][5]["point"]=[13,50]
        score=watch_optical.pressure([{**first,"kept":True}],film)
        self.assertEqual(score["screen_true"],1)
        self.assertEqual(score["screen_pair_true"],1)
        self.assertEqual(score["close_true"],1)
        score=watch_optical.pressure([{**first,"kept":True,"owner":500}],film)
        self.assertEqual(score["screen_compared"],0)
        self.assertEqual(score["screen_total"],1)

    def test_mapping_includes_missing_positions_and_excludes_real_movement_from_camera_jumps(self):
        from copy import deepcopy
        def point(i,error,scene=8,track=1):
            label,output=frame(n=2)
            label["objects"][0]["point"]=[10+i*3,51]
            output.update(scene=scene,t=i*.1)
            actor=output["p"][0]
            actor[0]=track
            actor[7:]=[10+i*3+error,51] if error is not None else []
            return gs_match.pair(i,label,output)
        film=[point(0,0),point(1,0),point(2,3),point(3,None),point(4,1),point(5,7,scene=10),point(6,0,scene=10,track=9)]
        counts=watch_optical.registration(film,10)
        self.assertEqual(counts['pitch_ref'],14)
        self.assertEqual(counts['pitch_box'],14)
        self.assertEqual(counts['pitch_position'],13)
        self.assertEqual(counts['pitch_2m'],11)
        self.assertEqual(counts['pitch_jump'],1)
        self.assertEqual(counts['pitch_adjacent'],7)
        old=deepcopy(film)
        old[0].pairs[0][7]+=5
        old[2].pairs[0][7:]=[]
        counts=watch_optical.registration(film,10,old)
        self.assertEqual(counts['paired_position'],12)
        self.assertEqual(counts['paired_gained_2m'],1)
        self.assertEqual(counts['paired_lost_2m'],0)
        self.assertEqual(counts['paired_jump_before'],1)
        self.assertEqual(counts['paired_jump_after'],0)
        with self.assertRaises(ValueError):
            watch_optical.registration(film,10,old[1:])

    def test_same_screen_box_is_not_enough_after_an_identity_swap(self):
        film=[]
        for k in range(4):
            label,out=frame()
            out['t']=k/10
            if k==2:
                out['p'][0][0],out['p'][1][0]=out['p'][1][0],out['p'][0][0]
            if k==3:
                label['objects']=[]
            film.append(gs_match.pair(k,label,out))
        marks=[dict(t=k/10,origin=0,scene=5,id=1) for k in range(1,4)]
        counts=watch_optical.pointers(marks,film)
        self.assertEqual(counts['label_ticks'],3)
        self.assertEqual(counts['label_compared'],2)
        self.assertEqual(counts['label_same'],1)
        self.assertEqual(counts['label_swapped'],1)
        self.assertEqual(counts['label_sequences'],1)
        with self.assertRaises(ValueError):
            watch_optical.pointers([dict(marks[0],origin=.3)],film)

    def test_player_motion_uses_vector_error_and_requires_one_person_all_the_way(self):
        def film(swap=False,skip=False):
            for k in range(11):
                label,out=frame(n=2)
                out['t']=k/10
                # The absolute coordinates have a common three metre bias.
                label["objects"][0]['point']=[36+.3*k,18]
                label["objects"][1]['point']=[46,18]
                out["p"][0][7:]=[39+.3*k,18]
                out["p"][1][7:]=[49,18]
                if swap and k==4:
                    out["p"][0][0],out["p"][1][0]=2,1
                if skip and k==5:
                    label["objects"].pop(0)
                yield gs_match.pair(k,label,out)
        path=dict(start=0,end=1,id=1,scene=5,rival=2,kind="pick",ticks=11)
        def score(**kw):
            return watch_optical.paths([path],list(film(**kw)))
        fresh=score()
        self.assertEqual((fresh["pick_paths"],fresh["pick_within1"],fresh["pick_space1"]),(1,1,1))
        self.assertEqual(fresh["pick_full"],1)
        changed=score(swap=True)
        self.assertEqual((changed["pick_swap"],changed["pick_compared"]),(1,0))
        unseen=score(skip=True)
        self.assertEqual((unseen["pick_full"],unseen["pick_compared"]),(0,1))
        with self.assertRaises(ValueError):
            watch_optical.paths([{**path,"scene":3}],list(film()))
        drift=list(film())
        drift[-1].pairs[0][8]+=4
        counts=watch_optical.paths([path],drift)
        self.assertEqual((counts["pick_compared"],counts["pick_within2"]),(1,0))

    def test_shape_lanes_require_same_people_visible_on_the_correct_side(self):
        def film(change=False,swap=False):
            for k in range(7):
                label,out=frame(n=6)
                out["t"]=k/10
                for i,item in enumerate(label["objects"][:6]):
                    item["point"]=[30+i*2,30 if i<5 else 61]
                    out["p"][i][7:]=item["point"][:]
                if change and k==3:
                    label["objects"][0]["point"][1]=8
                if swap and k==2:
                    out["p"][1][0],out["p"][2][0]=3,2
                yield gs_match.pair(k,label,out)
        shape=dict(start=0,end=.6,scene=5,index=1,players=[1,2,3,4,5])
        score=lambda **kw:watch_optical.lanes([shape],list(film(**kw)))
        self.assertEqual(score()["lane_exact"],1)
        self.assertEqual(score()["lane_supported"],1)
        self.assertEqual(score()["lane_actors"],5)
        self.assertEqual(score(change=True)["lane_confirmed"],4)
        self.assertEqual(score(change=True)["lane_exact"],0)
        self.assertEqual(score(swap=True)["lane_swap"],2)
        self.assertEqual(score(swap=True)["lane_supported"],0)
        with self.assertRaises(ValueError):
            watch_optical.lanes([{**shape,"players":[1,1,4]}],list(film()))

    def test_distance_pair_does_not_count_equal_shared_bias_as_gap_or_shared_motion(self):
        def rows(swap=False):
            for i in range(9):
                label,out=frame(n=2)
                out["t"]=i/10
                label["objects"][0]["point"]=[34+i*.5,20]
                label["objects"][1]["point"]=[40,20]
                out["p"][0][7:]=[38+i*.5,23]
                out["p"][1][7:]=[44,23]
                if swap and i==2:
                    out["p"][0][0],out["p"][1][0]=2,1
                yield gs_match.pair(i,label,out)
        c=dict(a=1,b=2,start=0,end=.8,scene=5,kind="closing",begin=6,now=2)
        counts=watch_optical.duels([c], list(rows()))
        self.assertEqual((counts["pair_compared"],counts["pair_direction"],counts["pair_1m"]),(1,1,1))
        failed=watch_optical.duels([c],list(rows(True)))
        self.assertEqual((failed["pair_compared"],failed["pair_swap"]),(0,1))
        with self.assertRaises(ValueError):
            watch_optical.duels([{**c,"now":7}],list(rows()))

class MarkingTests(unittest.TestCase):
    def test_claim_uses_the_capture_clock_and_the_nearest_visible_opponents(self):
        label,output=frame()
        output["t"]=3.4
        # Actor 5 is A at x=12. Nearest two H reference centres at x=14 and x=18.
        label["objects"][5]["point"]=[14,50]
        film=[gs_match.pair(1,label,output)]
        common=dict(captured=3.4,shown=4.0,scene=5,id=5,side='A')
        queries=[
            dict(**common,kind="tight",n=1,surface="desk"),
            dict(**common,kind="group",n=2,surface="banner"),
            dict(**common,kind="group",n=3,surface="banner"),
            dict(**{**common,"id":66},kind="group",n=2,surface="banner")
        ]
        result=watch_optical.marking(queries,film)
        self.assertEqual(result["desk_tight_right"],1)
        self.assertEqual(result["banner_group_count"],3)
        self.assertEqual(result["banner_group_seen"],2)
        self.assertEqual(result["banner_group_right"],1)
        with self.assertRaises(ValueError):
            watch_optical.marking([{**queries[0],"shown":2}],film)

    def test_claim_cannot_gain_credit_from_unmatched_or_reversed_colours(self):
        label,output=frame()
        output["t"]=0
        film=[gs_match.pair(1,label,output)]
        common=dict(captured=0,shown=0,scene=5,id=5,side='H',kind='single',n=1,surface="desk")
        counts=watch_optical.marking([common],film)
        self.assertEqual(counts["desk_single_count"],1)
        self.assertEqual(counts["desk_single_seen"],0)
