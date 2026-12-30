"""A conflicting shirt can suspend a team claim without losing the track."""

from types import SimpleNamespace

import numpy as np

from football.tracks import doubtful_kits


def squad():
    def person(i, side, color, role="player"):
        bgr = np.array(list(bytes.fromhex(color))[::-1], float)
        return SimpleNamespace(track=i, side=side, color=bgr, kind=role)

    return [
        person(1, "H", "83a545"),
        person(2, "H", "739b40"),
        person(3, "H", "89b457"),
        person(4, "A", "d4d7d6"),
        person(5, "A", "e4ebef"),
        person(6, "A", "e0e3e3"),
        person(7, "H", "b84637"),
        person(8, "A", "f8b456", "keeper"),
        person(9, "?", "d4d5d6"),
        person(10, "H", "d9dddf"),
    ]


def test_an_outlier_and_an_opposing_shirt_are_not_a_team_decision():
    people = squad()
    before = [(p.track, p.side, p.kind) for p in people]
    assert set(doubtful_kits(people)) == {7, 10}
    assert before == [(p.track, p.side, p.kind) for p in people]
    assert set(doubtful_kits(people[::-1])) == {7, 10}


def test_a_solo_player_has_no_other_shirt_for_comparison():
    people = squad()
    assert not doubtful_kits([])
    assert not doubtful_kits(people[6:7])
    assert not doubtful_kits([people[0], people[3]])
    people[1].color = None
    assert not doubtful_kits(people[:2])


def test_low_chroma_keeper_versus_a_dark_kit_needs_more_than_hue():
    people = squad()[:6]
    for p in people[:3]:
        p.color = np.array([52, 74, 75])
    people[2].color = np.array([131, 153, 164])
    assert 3 in doubtful_kits(people)
    # Broad illumination changes for everyone are not individual outliers.
    for p in people[:3]:
        p.color = p.color * 0 + [101, 129, 140]
    assert not doubtful_kits(people)


def test_shadow_with_same_yellow_tint_is_still_yellow():
    players = squad()[:6]
    for p in players[:2]:
        p.color = np.array([118, 196, 197])
    players[2].color = np.array([30, 126, 127])
    assert not doubtful_kits(players)
    players[2].color = np.array([30, 125, 19])
    assert doubtful_kits(players) == [3]


def test_number_on_shirt_is_not_a_second_uniform():
    players = squad()[:6]
    for p in players[:2]:
        p.color = np.array([54, 75, 76])
    for p in players[3:]:
        p.color = np.array([71, 49, 155])
    player = players[2]
    player.box = [0, 0, 32, 65]
    player.color = np.array([151, 154, 143])
    frame = np.full((65, 32, 3), player.color, dtype=np.uint8)
    assert doubtful_kits(players, frame) == [3]
    frame[:, :14] = players[0].color
    frame[:, 14:20] = 226
    assert doubtful_kits(players, frame) == []
    # Don't rescue the other team's shirt on evidence from the number.
    player.color = players[3].color
    assert doubtful_kits(players, frame) == [3]


def test_display_colours_settle_while_tracker_keeps_learning():
    from football.tracks import KitDisplay
    view = KitDisplay()
    view.observe(0, None)
    view.observe(0.1, ["#555555", "#555555"])
    assert not view.history
    raw = ["#723b6b", "#d4c69a"]
    view.observe(0.2, raw)
    raw[0] = "#74356a"
    assert view.history == [{"t": 0.2, "colors": ["#723b6b", "#d4c69a"]}]
    for i in range(3, 52):
        view.observe(i / 10, ["#993d42", "#fdfdfd"])
    assert len(view.history) == 1
    view.observe(5.2, ["#368af2", "#fafdfb"])
    assert view.history[-1] == {"t": 5.2, "colors": ["#993d42", "#fdfdfd"]}
    for i in range(53, 220):
        view.observe(i / 10, ["#a83b32", "#e4e0e2"])
    assert len(view.history) == 3 and view.history[-1]["colors"] == ["#a83b32", "#e4e0e2"]
    for i in range(220, 400):
        view.observe(i / 10, ["#802724", "#d4d0d2"])
    assert len(view.history) == 3


def test_a_cut_and_minor_lighting_changes_do_not_advance_the_palette():
    from football.tracks import KitDisplay
    view = KitDisplay()
    view.observe(0, ["#993d42", "#efffff"])
    view.observe(80, ["#127723", "#dadada"])
    assert len(view.history) == 1
    for i in range(1, 240):
        view.observe(80 + i / 10, ["#993e42", "#effefe"])
    assert len(view.history) == 1
