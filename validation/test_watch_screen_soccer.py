"""Image-only claims: reference distances and identities are for scoring only."""
import unittest
from test_gamestate import frame
import gs_match
from watch_screen_soccer import compare


def film(cross=False):
    for j in range(5):
        label, current = frame()
        current["t"] = round(j/6, 4)
        # A and B really are 2 m apart, despite the predictions below.
        label["objects"][4]["point"] = [20+j*.5,30]
        label["objects"][5]["point"] = [22+j*.5,30]
        current["p"][4][7:] = [1,1]
        current["p"][5][7:] = [90,50]
        if cross and j==3:
            current["p"][5][0],current["p"][7][0] = 8,6
        yield gs_match.pair(j,label,current)


class ScreenPlayTests(unittest.TestCase):
    def test_two_teammates_use_box_widths_separate_from_ground_and_team(self):
        shots=[]
        for i in range(5):
            label,row=frame()
            row["t"]=i/6
            for slot,x in ((4,345),(2,217-37*i)):
                label["objects"][slot].update(box=[x*1.5,600,30,180],point=[30,30])
                row["p"][slot][3:7]=[x,400,x+20,520]
            shots.append(gs_match.pair(i,label,row))
        claim=dict(kind="mateWidening",a=3,b=5,since=0,index=4,scene=5,side="A",other="A")
        score=compare([claim],shots)
        self.assertEqual(score["mateWidening_visible"],1)
        self.assertEqual(score["mateWidening_continuous"],1)
        self.assertEqual(score["mateWidening_direction"],0)
        self.assertEqual(compare([{**claim,"kind":"mateClosing"}],shots)["mateClosing_visible"],0)
        self.assertEqual(compare([{**claim,"other":"H"}],shots)["mateWidening_visible"],0)

    def test_two_sided_pressure_uses_independent_ball_and_player_positions(self):
        shots=[]
        for i in range(3):
            label,row=frame()
            row["t"]=i/6
            for slot,x,y,xm in ((4,345,400,40),(5,217,400,37),(6,499,396,44)):
                label["objects"][slot].update(box=[x*1.5,y*1.5,30,180],point=[xm,30])
                row["p"][slot][3:7]=[x,y,x+20,y+120]
                row["p"][slot][7:]=[x*.12,57]
            label["objects"][-1]["box"]=[537,774,12,12]
            row["b"][:2]=[362,520]
            shots.append(gs_match.pair(i,label,row))
        claim=dict(kind="squeeze",a=5,b=6,rival=7,since=0,index=2,scene=5,
                   side="A",other="H",marking="H")
        seen=compare([claim],shots)
        self.assertEqual(seen["squeeze_visible"],1)
        self.assertEqual(seen["squeeze_both4"],1)
        self.assertEqual(seen["squeeze_ball_between"],1)
        for side in (-1,1):
            score=compare([{**claim,"nearer":side}],shots)
            self.assertEqual(score["squeeze_compared"],1)
            self.assertEqual(score["squeeze_side_match"],int(side==-1))
        self.assertEqual(compare([{**claim,"b":7,"rival":6}],shots)["squeeze_visible"],0)
        shots[1].label["objects"][-1]["box"][0]=824
        shots[2].label["objects"][6]["point"][0]=51
        other=compare([claim],shots)
        self.assertEqual(other["squeeze_visible"],1)
        self.assertEqual(other["squeeze_both4"],0)
        self.assertEqual(other["squeeze_ball_between"],0)

    def test_offset_third_teammate_is_verified_in_the_image_before_field_geometry(self):
        shots=[]
        for index in range(7):
            label,row=frame()
            row["t"]=index/6
            for which,x,y in ((0,30,400),(2,214,298),(4,400,400),(5,140,400)):
                label["objects"][which]["box"]=[x*1.5,y*1.5,30,180]
                row["p"][which][3:7]=[x,y,x+20,y+120]
            shots.append(gs_match.pair(index,label,row))
        claim=dict(kind="angle",a=1,b=5,mate=3,rival=6,since=0,index=6,scene=5,between=.5,
                   side="A",other="A",companion="A",marking="H",vertical=-1)
        matched=compare([claim],shots)
        self.assertEqual(matched["angle_visible"],1)
        self.assertEqual(matched["angle_continuous"],1)
        self.assertEqual(matched["angle_field_known"],1)
        self.assertEqual(matched["angle_field"],0)
        self.assertEqual(compare([{**claim,"vertical":1}],shots)["angle_visible"],0)
        shots[1].label["objects"][5]["box"][1]+=160
        self.assertEqual(compare([claim],shots)["angle_visible"],1)
        shots[-1].label["objects"][5]["box"][1]+=160
        self.assertEqual(compare([claim],shots)["angle_visible"],0)
        with self.assertRaises(ValueError):
            compare([{**claim,"between":.8}],shots)

    def test_two_pictures_require_a_matching_ball_and_shirt_at_both_ends(self):
        line=list(film())
        for j,q in enumerate(line):
            x=40 if not j else 280
            q.observed["b"][:2]=[x,519]
            q.label["objects"][-1]["box"]=[x*1.5-5,519*1.5-5,10,10]
        claim=dict(kind="foot",a=5,since=.3333,index=4,side="A",scene=5,previous=1,previousSide="A",at=0)
        matched=compare([claim],line)
        self.assertEqual(matched["foot_both"],1)
        self.assertEqual(matched["foot_expanded"],1)
        self.assertEqual(matched["foot_both_expanded"],1)
        self.assertEqual(compare([{**claim,"previousSide":"H"}],line)["foot_both"],0)
        line[0].label["objects"].pop()
        self.assertEqual(compare([claim],line)["foot_both"],0)
        with self.assertRaises(ValueError):
            compare([{**claim,"at":.5}],line)


    def test_gaps_change_independently_on_screen_and_on_ground(self):
        pictures=[]
        for i in range(8):
            label,row=frame()
            row["t"]=i/6
            for slot,x,xm in ((4,410,45),(5,270-i*12,42),(6,550+i*12,49)):
                label["objects"][slot].update(box=[x*1.5,600,30,180],point=[xm,30])
                row["p"][slot][3:7]=[x,400,x+20,520]
                row["p"][slot][7:]=[x*.12,57]
            pictures.append(gs_match.pair(i,label,row))
        claim=dict(kind="bothWider",a=6,b=7,rival=5,since=0,index=7,scene=5,
                   side="H",other="H",marking="A")
        seen=compare([claim],pictures)
        self.assertEqual(seen["bothWider_continuous"],1)
        self.assertEqual(seen["bothWider_field_known"],1)
        self.assertEqual(seen["bothWider_field"],0)
        self.assertEqual(compare([{**claim,"kind":"bothCloser"}],pictures)["bothCloser_visible"],0)
        # Make only one reference gap increase.
        pictures[-1].label["objects"][5]["box"][0]=270*1.5
        self.assertEqual(compare([claim],pictures)["bothWider_visible"],0)

    def test_lane_balance_checks_reference_boxes_and_both_endpoints(self):
        # The image distance to the player on the left decreases. No
        # change is recorded in ground coordinates. They must stay separate.
        pictures = []
        for i in range(8):
            label, row = frame()
            row["t"] = i/6
            x = 154 - 11*i
            label["objects"][5]["box"][0] = x*1.5
            label["objects"][5]["box"][1] = 556
            row["p"][5][3:7] = [x,371,x+20,491]
            pictures.append(gs_match.pair(i, label, row))
        claim = dict(kind="towardEdge", index=7, a=1, b=5, rival=6, since=0, side="A",
                     other="A", marking="H", horizontal=-1, scene=5)
        expected = compare([claim], pictures)
        self.assertEqual(expected["towardEdge_visible"], 1)
        self.assertEqual(expected["towardEdge_continuous"], 1)
        self.assertEqual(expected["towardEdge_field"], 0)
        wrong = compare([{**claim, "horizontal":1}], pictures)
        self.assertEqual(wrong["towardEdge_visible"], 0)
        reverse = compare([{**claim, "kind":"towardMiddle"}], pictures)
        self.assertEqual(reverse["towardMiddle_visible"], 0)
        pictures[1].pairs.clear()
        partial = compare([claim], pictures)
        self.assertEqual(partial["towardEdge_visible"], 1)
        self.assertEqual(partial["towardEdge_continuous"], 0)
        pictures[0].pairs.clear()
        self.assertEqual(compare([claim], pictures)["towardEdge_endpoints"], 0)

    def test_numerous_nearby_players_are_not_a_reference_for_ground_speed(self):
        samples = []
        for i, shot in enumerate(film()):
            current, picture = shot.observed,shot.label
            for j in (4,5):
                base = 30 + 60*j + 24*i
                picture["objects"][j]["box"] = [base*1.5,300,30,180]
                current["p"][j][3:7] = [base,200,base+20,320]
            samples.append(gs_match.pair(i,picture,current))
        claim = dict(kind="shadow", index=4, a=5, b=6, since=0, side="A", other="H",
                     reference=[1,2,7], horizontal=1, scene=5)
        compared = compare([claim],samples)
        self.assertEqual(compared["shadow_visible"],1)
        self.assertEqual(compared["shadow_continuous"],1)
        self.assertEqual(compared["shadow_field"],1)
        self.assertEqual(compared["shadow_directed"],1)
        self.assertEqual(compare([{**claim,"horizontal":-1}],samples)["shadow_visible"],0)
        with self.assertRaises(ValueError):
            compare([{**claim,"reference":[2,2,7]}],samples)
        samples[-1].label["objects"][5]["point"] = [21,30]
        contrary = compare([claim],samples)
        self.assertEqual(contrary["shadow_visible"],1)
        self.assertEqual(contrary["shadow_field"],1)
        self.assertEqual(contrary["shadow_directed"],0)
        samples[1].pairs.clear()
        self.assertEqual(compare([claim],samples)["shadow_continuous"],0)
        samples[0].pairs.clear()
        self.assertEqual(compare([claim],samples)["shadow_visible"],0)

    def test_referee_only_is_not_credited_as_a_marker(self):
        claim = dict(kind="duel", index=4, a=5, b=6, since=.3333, side="A", other="H", scene=5)
        pictures = list(film())

        def change(count, add):
            trial = list(pictures)
            for j, sample in enumerate(pictures[:count]):
                objects = list(sample.label["objects"])
                ref = {**objects[5], "role": "referee", "id": 102, "side": None}
                if add:
                    objects.append(ref)
                else:
                    objects[5] = ref
                trial[j] = gs_match.pair(j, {**sample.label, "objects": objects}, sample.observed)
            return compare([claim], trial)

        prior = change(2, False)
        self.assertEqual(prior["duel_referee"], 0)
        lone = change(3, False)
        self.assertEqual(lone["duel_referee"], 1)
        self.assertEqual(lone["duel_referee_repeated"], 0)
        repeated = change(5, False)
        self.assertEqual(repeated["duel_referee"], 1)
        self.assertEqual(repeated["duel_referee_repeated"], 1)
        self.assertEqual(repeated["duel_teams"], 0)
        self.assertEqual(change(5, True)["duel_referee"], 0)

    def test_a_screen_lane_can_miss_on_the_pitch(self):
        footage=list(film())
        # Move an opponent and a teammate into each other's image slots.
        for q in footage:
            left=q.label["objects"][1]
            right=q.label["objects"][5]
            left["box"],right["box"]=right["box"],left["box"]
            right["point"]=[40,20]
        claim=dict(kind="between",a=1,b=4,rival=6,since=0,index=4,side="A",
                   other="A",marking="H",scene=5)
        checks=compare([claim],footage)
        self.assertEqual(checks["between_visible"],1)
        self.assertEqual(checks["between_field"],0)
        self.assertEqual(compare([{**claim,"rival":8}],footage)["between_visible"],0)
        self.assertEqual(compare([{**claim,"marking":"A"}],footage)["between_visible"],0)

    def test_does_not_score_its_own_pitch_prediction(self):
        row=dict(kind="duel",index=4,a=5,b=6,since=.3333,side="A",other="H",scene=5)
        valid=compare([row],list(film()))
        self.assertEqual(valid["duel_claims"],1)
        self.assertEqual(valid["duel_confirmed"],1)
        self.assertEqual(valid["duel_near3"],1)
        self.assertEqual(valid["duel_hit"],1)
        changed=compare([row],list(film(True)))
        self.assertEqual(changed["duel_changed"],1)
        self.assertEqual(changed["duel_confirmed"],0)
        reversed_team=compare([{**row,"side":"H"}],list(film()))
        self.assertEqual(reversed_team["duel_confirmed"],0)
        for bad in [dict(scene=4),dict(index=7),dict(since=1)]:
            with self.assertRaises(ValueError):
                compare([{**row,**bad}],list(film()))

    def test_carry_needs_ground_movement_and_shows_missed_references(self):
        row=dict(kind="carry",index=4,a=5,since=0,side="A",scene=5)
        result=compare([row],list(film()))
        self.assertEqual(result["carry_move1"],1)
        unresolved=compare([{**row,"a":187}],list(film()))
        self.assertEqual(unresolved["carry_claims"],1)
        self.assertEqual(unresolved["carry_confirmed"],0)

    def test_screen_link_checks_actual_ball_boxes_and_foot_locations_between_both_ends(self):
        line=list(film())
        seen=[]
        for q,x in zip(line,[40,45,167,266,280],strict=True):
            q.observed["b"][:2]=[x,519]
            q.label["objects"][-1]["box"]=[x*1.5-5,519*1.5-5,10,10]
            seen.append(q.observed["t"])
        claim=dict(kind="link",a=1,b=5,side="A",other="A",scene=5,since=0,index=4,
                   leave=seen[1],arrive=seen[-2],seen=seen)
        score=compare([claim],line)
        self.assertEqual(score["link_traverse"],1)
        self.assertEqual(score["link_ball_frames"],5)
        self.assertEqual(score["link_box_hits"],5)
        line[2].label["camera"]=False
        image_only=compare([claim],line)
        self.assertEqual(image_only["link_confirmed"],0)
        self.assertEqual(image_only["link_traverse"],0)
        self.assertEqual(image_only["link_image_full"],1)
        self.assertEqual(image_only["link_image_agreed"],1)
        line[2].label["camera"]=True
        original=line[2].label["objects"][-1]
        original["box"][0]=61
        mismatch=compare([claim],line)
        self.assertEqual(mismatch["link_traverse"],0)
        self.assertEqual(mismatch["link_box_hits"],4)
        line[2].label["objects"].pop()
        self.assertEqual(compare([claim],line)["link_checkable"],0)
        for bad in [dict(leave=seen[4]),dict(seen=seen[::-1]),dict(kind="contest")]:
            with self.assertRaises(ValueError):
                compare([{**claim,**bad}],line)

    def test_screen_outcome_requires_both_endpoints_and_same_shirt(self):
        row=dict(kind="stayedNear",index=4,a=5,b=6,since=.3333,side="A",other="H",scene=5)
        frames=list(film())
        valid=compare([row],frames)
        self.assertEqual(valid["stayedNear_visible"],1)
        self.assertEqual(valid["stayedNear_continuous"],1)
        self.assertEqual(compare([{**row,"kind":"spread"}],frames)["spread_visible"],0)
        self.assertEqual(compare([row],list(film(True)))["stayedNear_visible"],0)
        del frames[3].pairs[5]
        partial=compare([row],frames)
        self.assertEqual(partial["stayedNear_visible"],1)
        self.assertEqual(partial["stayedNear_continuous"],0)
        del frames[4].pairs[5]
        self.assertEqual(compare([row],frames)["stayedNear_visible"],0)

    def test_support_requires_the_claimed_side_and_second_teammate(self):
        claim=dict(kind="bothSides",a=2,b=1,mate=4,since=0,index=4,side="A",other="A",
                   companion="A",horizontal=-1,scene=5)
        sample=list(film())
        score=compare([claim],sample)
        self.assertEqual(score["bothSides_visible"],1)
        self.assertEqual(score["bothSides_near_help"],1)
        self.assertEqual(compare([{**claim,"mate":6}],sample)["bothSides_visible"],0)
        self.assertEqual(compare([{**claim,"mate":3,"a":4}],sample)["bothSides_visible"],0)
        self.assertEqual(compare([{**claim,"horizontal":1}],sample)["bothSides_visible"],0)
        # The player at the end of the observation has a far-off reference position.
        sample[-1].label["objects"][3]["point"]=[60,22]
        self.assertEqual(compare([claim],sample)["bothSides_near_help"],0)
        self.assertEqual(compare([claim],sample)["bothSides_visible"],1)

    def test_mark_needs_the_right_opponent_beside_the_receiver(self):
        claim=dict(kind="covered",a=3,b=5,rival=6,marking="H",side="A",other="A",
            horizontal=1,since=0,index=4,scene=5)
        sample=list(film())
        self.assertEqual(compare([claim],sample)["covered_at_three"],1)
        self.assertEqual(compare([claim],sample)["covered_visible"],1)
        sample[-1].label["objects"][5]["point"]=[62,22]
        self.assertEqual(compare([claim],sample)["covered_at_three"],0)
        self.assertEqual(compare([{**claim,"marking":"A"}],sample)["covered_visible"],0)

    def test_goalkeepers_and_incomplete_associations_are_not_silently_dropped(self):
        claim=dict(kind="support",a=2,b=5,since=0,index=4,side="A",other="A",horizontal=1,scene=5)
        rows=list(film())
        for frame in rows:
            frame.label["objects"][4].update(role="goalkeeper",side="right")
        score=compare([claim],rows)
        self.assertEqual(score["support_keeper"],1)
        self.assertEqual(score["support_linked"],1)
        self.assertEqual(score["support_team_error"],1)
        self.assertEqual(score["support_teams"],0)
        del rows[3].pairs[1]
        mixed=compare([claim],rows)
        self.assertEqual(mixed["support_team_error"],1)
        self.assertEqual(mixed["support_linked"],0)
        self.assertEqual(mixed["support_teams"],0)
        self.assertEqual(mixed["support_visible"],0)

    def test_pass_support_uses_real_actor_points_and_tracks_omissions(self):
        from watch_screen_soccer import score_lanes
        rows=list(film())
        for row in rows:
            row.athletes[0]["point"]=[20,6]
            row.athletes[1]["point"]=[30,15]
            row.observed["owner"]=1
        item=dict(index=3,shown=.5,scene=5,side="A",sender=1,receiver=2,
                  direction="inside",since=0,asked=True)
        score=score_lanes([item],rows)
        self.assertEqual(score["inside_confirmed"],1)
        self.assertEqual(score["inside_continuous"],1)
        self.assertEqual(score["inside_linked"],1)
        self.assertEqual(score["inside_ball"],1)
        self.assertEqual(score["options"],1)
        self.assertFalse(score["team_error"])
        # Detection positions are unchanged; only the reference moves.
        rows[3].athletes[0]["point"]=[20,20]
        self.assertEqual(score_lanes([item],rows)["inside_confirmed"],0)
        rows[3].athletes[0]["point"]=[20,6]
        del rows[1].pairs[0]
        score=score_lanes([item],rows)
        self.assertEqual(score["inside_confirmed"],1)
        self.assertEqual(score["inside_continuous"],0)
        del rows[3].pairs[0]
        score=score_lanes([item],rows)
        self.assertEqual(score["inside_linked"],0)
        self.assertEqual(score["inside_confirmed"],0)
        self.assertEqual(score["inside"],1)
        self.assertEqual(score["options"],1)

    def test_pass_direction_does_not_justify_incorrect_kit_or_future_data(self):
        from watch_screen_soccer import score_lanes
        rows=list(film())
        for row in rows:
            row.observed["owner"]=1
        item=dict(index=3,shown=.5,scene=5,side="A",sender=1,receiver=7,
                  direction="parallel",since=0,asked=True)
        score=score_lanes([item],rows)
        self.assertEqual(score["team_error"],1)
        self.assertEqual(score["parallel_confirmed"],0)
        for bad in (dict(shown=.49),dict(scene=1),dict(receiver=1),dict(since=4)):
            with self.assertRaises(ValueError):
                score_lanes([{**item,**bad}],rows)

    def test_mapped_ball_response_is_not_a_pass(self):
        from watch_screen_soccer import score_positions
        data=[]
        for i in range(7):
            labels,current=frame()
            labels["objects"][-1]["point"]=[30,8 if i<3 else 17]
            labels["objects"][2]["point"]=[30,18]
            current.update(fieldLines=True,t=round(i/6,4),b=[100,200,.8,"joint",30,7+i])
            data.append(gs_match.pair(i,labels,current))
        item=dict(scene=5,index=6,start=0,points=[4,5,6],kind="inside",
                  relative="closer",receiver=3,side="A",shown=4)
        out=score_positions([item],data)
        self.assertEqual(out["direction_match"],1)
        self.assertEqual(out["relative_match"],1)
        self.assertEqual(out["hits"],4)
        data[-1].label["objects"][-1]["point"]=[30,3]
        out=score_positions([item],data)
        self.assertEqual(out["direction_match"],0)
        self.assertEqual(out["relative_match"],0)
        data[-1].label["objects"][-1]["point"]=None
        self.assertFalse(score_positions([item],data)["compared"])
        for wrong in (dict(shown=.9),dict(points=[4,5]),dict(points=[1,3,6]),dict(start=4)):
            with self.assertRaises(ValueError):
                score_positions([{**item,**wrong}],data)
        data[2].observed["fieldLines"]=False
        with self.assertRaises(ValueError):
            score_positions([item],data)
