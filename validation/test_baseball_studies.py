"""Hand-written examples for runner credit, footage overlap and pitching mechanics."""
from __future__ import annotations

from itertools import product
import unittest

import numpy as np

import diamond_flight as flight
import diamond_poses as limbs
import diamond_order as motion
import league_clock as intervals
import league_link as linker
import retro_credit
import retro_force as force
import retro_game
import retro_source as symbols


def play(**kwargs):
    line=dict.fromkeys((k for k,_ in retro_game.FIRST),"0")
    line.update(pa="1",event="62(3)/FO.2-H(E2);1-2",batter="D",ab="1",bip="1",
                br1_pre="A",br2_pre="B",br3_pre="C",br1_post="D",br2_post="A",br3_post="",
                runs="1",rbi="0",outs_pre="0",outs_post="1",vis_home="0",score_v="1",
                lob_id1="",lob_id2="",lob_id3="",_pitches=[("X",0,0)])
    line.update(kwargs)
    return line


class RunnerAndPitch(unittest.TestCase):
    def test_force_spot_requires_a_single_out_and_chain_of_runners(self):
        self.assertEqual(force.force_target(play()),3)
        for change in (dict(pa="0"),dict(outs_post="2"),dict(br2_pre=""),dict(br3_post="C"),
                       dict(event="62(3).2-H/FO"),dict(event="62(3)/FOO"),
                       dict(event="62(3)3/FO"),dict(event="62(B)/FO")):
            self.assertEqual(force.force_target(play(**change)),0)

    def test_credit_from_force_without_scoring_label(self):
        calls,spots,ambiguous,_,_,_=force.calls([play()])
        self.assertEqual(spots,[3])
        self.assertTrue(ambiguous)
        self.assertIsNone(calls["partial"])
        self.assertEqual(calls["specific"],["B"])
        self.assertEqual(force.calls([play(run3="wrong",rbi="3")])[0],calls)
        self.assertEqual(force.state(None,["B"]),"held")
        self.assertEqual(force.state(["C"],["B"]),"wrong")
        self.assertEqual(force.state(["B"],["B"]),"same")
        self.assertIsNone(retro_credit.joined([["A"],None,["D"]]))
        self.assertEqual(retro_credit.joined([[],["D"]]),["D"])

    def test_fouls_virtual_actions_and_continuation(self):
        self.assertEqual(symbols.counted("V1B+.CF*F>2X"),
               [("B",1,0),("C",2,0),("F",2,1),("F",2,2),("X",2,2)])
        row=dict(nump="1",pitches="BF.1C",balls="1",strikes="1")
        seq,new,count=symbols.read_sequence(row,"BF")
        self.assertEqual((seq,new,count["unusual"],count["countDiff"]),("BFC",[("C",1,1)],0,0))
        row["nump"]="0"
        self.assertEqual(symbols.read_sequence(row,"BFC")[1],[])
        with self.assertRaises(ValueError):
            symbols.read_sequence(dict(row,nump="4"))
        with self.assertRaises(ValueError):
            symbols.counted("ZZ")

    def test_end_of_turn_resets_prior(self):
        items=[dict(pn=str(i+1),inning="1",top_bot="top",pa=str(int(i>0)),outs_post="0",
                    balls="",strikes="",nump="1",pitches=text)
               for i,text in enumerate(("B","B.X","C"))]
        checks=symbols.sequence(items)
        self.assertEqual((checks["inherited"],checks["unusual"]),(1,0))
        self.assertEqual(items[1]["_pitches"],[("X",1,0)])
        self.assertEqual(items[2]["_pitches"],[("C",0,0)])


class PairedFootage(unittest.TestCase):
    def test_overlap_duration_counts_shared_play_once(self):
        a=[(100,160),(140,200),(200,240)]
        self.assertEqual(intervals.merge(a),[[100,240]])
        self.assertEqual(intervals.intersections(a,[(125,150),(130,160),(180,200)]),(2,55))
        with self.assertRaises(ValueError):
            intervals.merge([(8,8)])

    def test_only_required_path_pairs_can_be_credited(self):
        cost,pairs,missing,extra=linker.mandatory("BSSB","BSB")
        self.assertEqual((cost,pairs,missing,extra),(1,[(0,0),(3,2)],0,0))
        self.assertEqual(linker.mandatory("BS","SS")[1],[(0,0),(1,1)])
        with self.assertRaises(ValueError):
            linker.binary("UB")

    def test_match_score_matches_complete_grids(self):
        words=["".join(x)for n in range(5)for x in product("BS",repeat=n)]
        for s in words:
            self.assertEqual(linker.distances(s,words),[int(linker.grid(s,t)[-1,-1])for t in words])


class PitchExperiments(unittest.TestCase):
    def test_crossing_time_keeps_inbound_root(self):
        for a in (-.3,0,3.2):
            t=flight.clock(-40,a,flight.BAND)
            self.assertTrue(0<t<1)
            self.assertLess(-40+a*t,0)
            self.assertAlmostEqual(flight.ORIGIN-40*t+.5*a*t*t,flight.BAND,places=10)
        with self.assertRaises(ValueError):
            flight.clock(2,0,0)
        with self.assertRaises(ValueError):
            flight.clock(-1,10,0)

    def test_flight_inputs_do_not_include_final_label(self):
        v=dict(zip(flight.NUMS,[-1,54,6,2,-130,-3],strict=True),spin_axis="180",
               release_spin_rate="2200",p_throws="R",pitch_type="FF",plate_x="1",plate_z="3")
        a,b=flight.observed(v),flight.observed(dict(v,plate_x="0",plate_z="-12",az="-90"))
        x,t=flight.forward(a,"bare")
        x2,t2=flight.forward(b,"bare")
        np.testing.assert_array_equal(x,x2)
        self.assertEqual(t,t2)
        self.assertTrue(0<t<1)
        self.assertEqual(flight.reference(v).tolist(),[flight.field.FT,3*flight.field.FT])
        with self.assertRaises(ValueError):
            flight.forward(a,"bare",25)
        with self.assertRaises(ValueError):
            flight.observed(dict(v,vy0="130"))

    def test_knee_and_ankle_must_agree(self):
        data=np.zeros((3,51))
        data[:,34]=data[:,37]=100
        data[1,43]=data[1,49]=48
        self.assertEqual(limbs.tilt(data),"R")
        data[1,49]=-24
        self.assertEqual(limbs.tilt(data),"?")
        data[1,43]=data[1,49]=-48
        self.assertEqual(limbs.tilt(data),"L")
        with self.assertRaises(ValueError):
            limbs.tilt(data[:,:34])

    def test_directional_stages_and_reset(self):
        cues=[(.12,.25,.04,.08),(.15,.4,.25,.35),(.43,.32,.09,.1)]
        self.assertEqual(motion.orders(cues),[0,0,2])
        self.assertEqual(motion.orders(cues[1:]),[0,1])
        self.assertEqual(motion.orders(cues[::-1]),[0,0,0])
        full=motion.orders(cues+[None]*25)
        self.assertEqual(full[:3],motion.orders(cues))
        self.assertEqual(full[-1],0)
        self.assertEqual(motion.lag([0],20,full,2),2)
        with self.assertRaises(ValueError):
            motion.lag([1],20,full,1)


if __name__=="__main__":
    unittest.main()

