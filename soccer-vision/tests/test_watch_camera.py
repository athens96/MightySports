"""Small, distant moving players must not look like a frozen video to the viewer."""

import cv2 as cv
import numpy as np

from football.analysis import Repeat
from football.camera import Camera


def panorama(offset):
    rng = np.random.default_rng(1928)
    panel = cv.resize(rng.integers(54, 109, (8, 12), dtype=np.uint8), (1280, 192))
    for i in range(14):
        center = (145 + i * 60 + offset, 95 + (i % 4) * 9)
        cv.circle(panel, center, 2, 205 if i % 2 else 14, -1)
    return panel


def test_distributed_motion_matters_even_with_a_nearly_unchanged_image():
    camera = Camera()
    for i in range(20):
        gray = panorama(i * 2)
        camera.step(cv.cvtColor(gray, cv.COLOR_GRAY2BGR), i / 6)
    assert camera.still == 0
    for i in range(20, 32):
        still = gray.copy()
        cv.putText(still, str(i), (25, 20), cv.FONT_HERSHEY_SIMPLEX, 0.4, 190, 1)
        camera.step(cv.cvtColor(still, cv.COLOR_GRAY2BGR), i / 6)
    assert camera.still >= 1


def test_moving_across_the_same_pitch_is_not_a_replay_but_a_repeated_pair_is():
    check = Repeat()
    first = [panorama(i * 2) for i in range(4)]
    for i, frame in enumerate(first):
        assert not check.match(frame, i / 6)
    for i in range(4):
        assert not check.match(panorama(25 + i * 2), 10 + i / 6)
    assert not check.match(first[0], 20)
    assert check.match(first[1], 20 + 1 / 6)


def top_image(offset=0, pitch=True):
    image = np.full((720, 1280, 3), [87, 148, 101], np.uint8)
    pen = (225, 238, 229)
    corner = np.array([115, 20])

    def uv(x, y):
        return tuple((np.array([x, y]) * 10 + corner).astype(int).tolist())

    cv.rectangle(image, uv(0, 0), uv(105, 68), pen, 2)
    if pitch:
        cv.circle(image, uv(52.5, 34), 92, pen, 2)
        cv.line(image, uv(52.5, 0), uv(52.5, 68), pen, 2)
        for x, s in ((0, 1), (105, -1)):
            cv.rectangle(image, uv(x, 13.84), uv(x + s * 16.5, 54.16), pen, 2)
    for x, colour in ((27, (239, 240, 235)), (65, (170, 30, 20))):
        for i in range(8):
            u, v = uv(x + 12 * (i % 2), 8 + 7 * i)
            u += offset
            cv.circle(image, (u, v), 4, colour, -1)
            cv.circle(image, (u + 1, v + 2), 2, (34, 20, 21), -1)
    return image


def test_an_empty_graphic_or_a_single_border_is_not_a_soccer_pitch():
    from football.highview import field_matrix

    for pic in [top_image(pitch=False), np.zeros((216, 320, 3), np.uint8)]:
        assert field_matrix(pic) is None


def test_full_pitch_registration_uses_touchlines_midfield_and_box_marks():
    from football.highview import field_matrix, high_players
    from football.pitch import project
    from football.tracks import Kits

    image = top_image()
    matrix = field_matrix(image)
    assert matrix is not None
    np.testing.assert_allclose(
        project(matrix, [[115, 20], [1165, 700], [640, 360]]), [[0, 0], [105, 68], [52.5, 34]], atol=0.5
    )
    players = high_players(image, matrix)
    Kits().observe(players)
    assert len(players) == 16
    assert len([p for p in players if p.side == "H"]) == 8
    assert len([p for p in players if p.side == "A"]) == 8


def test_high_camera_tracks_two_kits_without_inventing_control_and_stops_at_a_cut():
    from football.analysis import Pipeline, settings

    class EmptyCamera:
        detail = specialist = False

        def people(self, img):
            return [], []

    cfg = settings({"mode": "standard", "ocr": False}, 60)
    pipeline = Pipeline(cfg, EmptyCamera())
    frames = [pipeline.observe(i / 6, top_image(i * 4)) for i in range(18)]
    assert all(f["state"] == "play" and f["map"] and f.get("overhead") for f in frames)
    assert not any(f["b"] or f["owner"] or f.get("calibrated") for f in frames)
    assert not pipeline.game.events
    for row in frames:
        assert len(row["p"]) == 16
        assert sorted(row["p"][i][1] for i in range(16)) == ["A"] * 8 + ["H"] * 8
        assert {p[0] for p in row["p"]} == {p[0] for p in frames[0]["p"]}
    person = min(frames[0]["p"], key=lambda p: p[8])
    moved = next(p for p in frames[-1]["p"] if p[0] == person[0])
    assert abs(moved[7] - person[7] - 6.8) < 0.25
    last = pipeline.observe(3, top_image(pitch=False))
    assert not last.get("overhead") and not last["p"] and not last["map"]


def test_a_third_vivid_kit_is_not_promoted_to_either_overhead_team():
    from football.highview import assign_sides, field_matrix, high_players
    from football.tracks import Kits

    image = top_image()
    cv.circle(image, (310, 350), 5, (45, 135, 245), -1)
    players = high_players(image, field_matrix(image))
    assign_sides(players, Kits())
    outsider = min(players, key=lambda p: abs(p.foot[0] - 310))
    assert abs(outsider.foot[0] - 310) < 3
    assert outsider.side == "?"


def test_a_small_occlusion_in_one_boundary_does_not_erase_all_players():
    from football.highview import field_matrix
    from football.pitch import project

    image = top_image()
    cv.rectangle(image, (344, 14), (356, 24), (136, 35, 25), -1)
    m = field_matrix(image)
    assert m is not None
    np.testing.assert_allclose(
        project(m, [[115, 20], [640, 360], [1165, 700]]), [[0, 0], [52.5, 34], [105, 68]], atol=0.5
    )


def test_only_current_score_panels_can_keep_a_confirmed_sentence_over_an_obstruction(monkeypatch):
    from football import captions

    reader = captions.ScoreReader()
    pair = ((214, 168, 12), (254, 168, 12))
    monkeypatch.setattr(captions, "locate", lambda image: [pair])
    monkeypatch.setattr(captions, "read_digits", lambda engine, image, pair: [0, 1])
    monkeypatch.setattr(captions, "read_lines", lambda engine, image: (["FCB 0 WAKE 1st 23:58"], 0.99))
    screen = np.zeros((200, 500, 3), np.uint8)
    cv.rectangle(screen, (96, 151), (232, 183), (14, 16, 120), -1)
    cv.rectangle(screen, (233, 151), (387, 183), (140, 16, 55), -1)
    for x, s in [(142, "FCB"), (209, "0"), (248, "1"), (276, "WAKE")]:
        cv.putText(screen, s, (x, 173), cv.FONT_HERSHEY_SIMPLEX, 0.48, (255, 255, 255), 1)
    assert reader.panels(screen, 0.1, None)
    assert not reader.same_board(screen, 0.2)
    assert reader.panels(screen, 0.5, None)
    blocker = screen.copy()
    blocker[:148] = (160, 70, 88)
    assert reader.same_board(blocker, 0.6)
    assert not reader.same_board(np.zeros_like(screen), 0.6)
    assert not reader.same_board(screen[:180], 0.6)
    blocker[154:181, 236:330] = (235, 130, 10)
    assert not reader.same_board(blocker, 0.7)
    assert not reader.same_board(screen, 7)
    assert not reader.same_board(screen, 0.35)
    events = list(reader.events)
    reader.gap(0.62, hard=True)
    assert not reader.same_board(screen, 0.65)
    assert reader.events == events


def test_score_panel_never_turns_an_obstruction_into_live_tracking_or_survives_a_cut(monkeypatch):
    from football.analysis import Pipeline, settings

    pipeline = Pipeline(settings({"ocr": False, "skip": [[1, 1.2]]}, 60), None)
    frame = top_image()
    monkeypatch.setattr(pipeline.camera, "step", lambda img, t: t == 0.8)
    monkeypatch.setattr(pipeline.repeat, "match", lambda gray, t: False)
    monkeypatch.setattr(type(pipeline.overhead), "locate", lambda *_: None)

    def temporarily_lost(t, img, f):
        f["state"] = "play" if t in (0, 0.5, 0.9) else "off"

    monkeypatch.setattr(pipeline, "on_field", temporarily_lost)
    monkeypatch.setattr(pipeline.read, "same_board", lambda img, t: t != 0.3)
    assert pipeline.observe(0, frame)["state"] == "play"
    assert pipeline.observe(0.1, frame)["sameBoard"]
    obscured = pipeline.observe(0.2, frame)
    assert obscured["state"] == "close" and not obscured["p"] and not obscured["b"]
    assert pipeline.observe(0.3, frame)["state"] == "off"
    assert pipeline.observe(0.4, frame)["state"] == "off"
    pipeline.observe(0.5, frame)
    assert pipeline.observe(0.8, frame)["state"] == "off"
    pipeline.observe(0.9, frame)
    assert pipeline.observe(1, frame)["state"] == "skip"
    assert pipeline.observe(1.2, frame)["state"] == "off"
    assert not pipeline.game.events
