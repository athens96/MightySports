"""Identity, occlusion, team ambiguity and possession evidence."""

import cv2 as cv
import numpy as np
import pytest
from courts.detector import Box
from courts.geometry import Geometry, Settings, Shot
from courts.tracking import BallTracker, People, ball_contact


def setup(sport="basketball", **kw):
    opt = {
        "sport": sport,
        "view": "full",
        "anchors": [[0.15, 0.2], [0.85, 0.2], [0.85, 0.8], [0.15, 0.8]],
        "colors": ["#d84534", "#2a5bdb"],
        "camera": "fixed",
    }
    opt.update(kw)
    cfg = Settings.from_dict(opt)
    plane = Geometry(cfg, 1000, 620) if cfg.anchors else None
    return cfg, Shot("play" if plane else "unmapped", 1, plane)


def blank():
    return np.full((620, 1000, 3), (75, 140, 185), np.uint8)


def person(shot, x, y, team=0, image=None, score=0.92):
    u, v = shot.plane.pixel((x, y)) if shot.plane else (x, y)
    box = Box("person", (u - 9, v - 46, u + 9, v), score, "yolox")
    if image is not None:
        bgr = [(52, 69, 216), (219, 91, 42), (120, 120, 120)][team]
        cv.rectangle(
            image, (int(u) - 8, int(v) - 43), (int(u) + 8, int(v) - 3), bgr, -1
        )
    return box


def ball(x, y, score=0.68):
    return Box("ball", (x - 3, y - 3, x + 3, y + 3), score, "yolox")


def test_crossing_with_dropped_frame_and_reordered_boxes_preserves_teams_and_tracks():
    cfg, shot = setup()
    p = People(cfg)
    for i in range(10):
        img = blank()
        a = person(shot, 10 + 0.52 * i, 5, 0, img)
        b = person(shot, 14 - 0.52 * i, 6, 1, img)
        rows = p.update(
            img, i * 0.1, shot, [b] if i == 4 else [a, b] if i % 2 else [b, a]
        )
        if i == 0:
            known = {r.side: r.label for r in rows}
            assert set(known) == {"A", "B"}
        if i == 4:
            assert len(rows) == 1
        assert all(r.label == known[r.side] for r in rows)
        if i == 9:
            assert next(q for q in rows if q.side == "A").xy[0] == pytest.approx(
                14.68, abs=0.04
            )
    shot.scene += 1
    assert not set(known.values()).intersection(
        q.label for q in p.update(img, 1.1, shot, [a, b])
    )


def test_absent_players_are_not_reported_and_long_occlusion_expires():
    cfg, shot = setup()
    p = People(cfg)
    img = blank()
    a = person(shot, 9, 11, 0, img)
    first = p.update(img, 0, shot, [a])
    for i in range(1, 16):
        assert p.update(img, i * 0.1, shot, []) == []
    assert p.update(img, 1.6, shot, [a])[0].label != first[0].label


def test_bench_and_miniature_detections_are_suppressed_and_unidentified_teams_abstain():
    cfg, shot = setup(colors=[])
    img = blank()
    boxes = [
        person(shot, 9, 10, 0, img),
        person(shot, 22, 19, 1, img),
        Box("person", (420, 240, 428, 248), 0.8, "rtmo"),
    ]
    seen = People(cfg).update(img, 0, shot, boxes)
    assert len(seen) == 1
    assert seen[0].side == "?"
    assert ball_contact(seen, None, cfg) is None


def test_ambiguous_contacts_are_suppressed_and_wrist_is_evidence():
    cfg, shot = setup()
    img = blank()
    a = person(shot, 11, 6, 0, img)
    b = person(shot, 11.95, 6, 1, img)
    u, v = a.foot
    obj = ball(u + 12, v - 25)
    seen = People(cfg).update(img, 0, shot, [a, b])
    assert ball_contact(seen, obj, cfg) is None
    a.joints = np.zeros((12, 3))
    a.joints[4] = [u + 11, v - 26, 0.9]
    result = ball_contact(seen, obj, cfg)
    assert result["id"] == next(p.label for p in seen if p.side == "A")
    assert result["evidence"] == "wrist"
    assert ball_contact(seen, ball(u, v - 92), cfg) is None


def test_tennis_sides_follow_net_without_assigning_spectators_or_duplicate_singles():
    cfg, shot = setup("tennis", colors=[])
    img = blank()
    boxes = [
        person(shot, 1, 5, 0, img),
        person(shot, 21, 3, 0, img),
        person(shot, 13.5, -2, 1, img, 0.32),
    ]
    seen = People(cfg).update(img, 0, shot, boxes)
    assert sorted(q.side for q in seen) == ["A", "B"]
    assert sorted(round(q.xy[0]) for q in seen) == [1, 21]
    cfg2, _ = setup("tennis", colors=[], match="doubles")
    seen2 = People(cfg2).update(
        img,
        0,
        shot,
        [*boxes[:2], person(shot, 7, 2, 0, img), person(shot, 14, 6, 0, img)],
    )
    assert len(seen2) == 4


def test_unmapped_has_no_tennis_team_no_ground_geometry():
    cfg, shot = setup("tennis", anchors=[], colors=[])
    img = blank()
    rows = People(cfg).update(img, 0, shot, [person(shot, 530, 352, 1, img)])
    assert len(rows) == 1 and rows[0].side == "?" and rows[0].xy is None
    assert rows[0].packet(1000, 620)["x"] is None


def test_ball_cannot_teleport_or_persist_without_measurements_and_reset_after_cut():
    cfg, shot = setup()
    tracker = BallTracker(cfg)
    img = blank()
    assert tracker.update(img, 0, shot, [ball(450, 280)], []).center == (450, 280)
    observed = tracker.update(
        img, 0.08, shot, [ball(900, 470, 0.98), ball(462, 282, 0.44)], []
    )
    assert observed.center == (462, 282)
    assert tracker.update(img, 0.16, shot, [], []) is None
    assert tracker.update(img, 0.24, shot, [ball(915, 445, 0.92)], []) is None
    shot.scene += 1
    assert tracker.update(img, 0.3, shot, [ball(910, 450, 0.9)], []).center == (
        910,
        450,
    )


def test_colour_fallback_uses_motion_and_size_and_ignores_fixtures_and_still_frames():
    from courts.features import Motion

    cfg, shot = setup()
    base = blank()
    a = person(shot, 11, 6, 1, base)
    x, y = map(round, a.center)
    cv.circle(base, (x - 19, y), 4, (23, 44, 186), -1)
    rows = People(cfg).update(base, 0, shot, [a])
    m = Motion(cfg)
    assert m.observe(base, 0, shot, rows) == []
    assert m.observe(base, 0.08, shot, rows) == []
    frame = base.copy()
    cv.circle(frame, (x + 14, y), 4, (23, 44, 186), -1)
    found = m.observe(frame, 0.16, shot, rows)
    assert found and abs(found[0].center[0] - (x + 14)) < 3
    assert all(o.source == "motion" and o.center[0] > x for o in found)
    shot.scene += 1
    assert not m.observe(base, 0.24, shot, rows)


def test_tennis_lime_ball_must_be_new_and_does_not_trigger_on_a_static_line():
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[])
    initial = blank()
    p = person(shot, 3, 6, 1, initial)
    cv.line(initial, (30, 260), (950, 260), (245, 245, 245), 3)
    rows = People(cfg).update(initial, 0, shot, [p])
    new = initial.copy()
    cv.circle(new, (460, 280), 3, (40, 248, 225), -1)
    m = Motion(cfg)
    m.observe(initial, 0, shot, rows)
    motion = m.observe(new, 0.05, shot, rows)
    assert len(motion) == 1
    assert motion[0].center == pytest.approx((460, 280), abs=1.5)
    assert not m.observe(new, 0.1, shot, rows)


def test_six_similar_jerseys_do_not_remove_a_real_player_or_overstate_team_counts():
    cfg, shot = setup()
    img = blank()
    boxes = [person(shot, 6 + i * 2, 5, 0, img) for i in range(6)]
    boxes.extend(person(shot, 6 + i * 2, 9, 1, img) for i in range(4))
    seen = People(cfg).update(img, 0, shot, boxes)
    assert len(seen) == 10
    assert sum(o.side == "A" for o in seen) <= 5
    assert sum(o.side == "?" for o in seen) >= 1


def test_one_bad_uniform_reading_does_not_split_a_moving_track():
    cfg, shot = setup()
    p = People(cfg)
    labels = []
    for i in range(8):
        image = blank()
        a = person(shot, 7 + i * 0.23, 6, 1 if i == 5 else 0, image)
        row = p.update(image, i * 0.1, shot, [a])[0]
        labels.append(row.label)
        assert row.side == "A"
    assert len(set(labels)) == 1


def test_tennis_motion_never_accepts_brown_clay_or_spectator_lights_below_the_baseline():
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[])
    a = blank()
    b = a.copy()
    cv.circle(b, (520, 272), 3, (45, 134, 182), -1)
    cv.circle(b, (520, 604), 3, (35, 241, 229), -1)
    tracker = Motion(cfg)
    tracker.observe(a, 0, shot, [])
    assert tracker.observe(b, 0.1, shot, []) == []
    candidate = Box("ball", (518, 602, 522, 606), 0.87, "tennis")
    assert BallTracker(cfg).update(b, 0.1, shot, [candidate], []) is None


def test_bright_background_wobble_is_not_motion_inside_a_tennis_court():
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[])
    img = blank()
    m = Motion(cfg)
    m.observe(img, 0, shot, [])
    noisy = img.copy()
    cv.rectangle(noisy, (170, 200), (470, 300), (30, 250, 220), -1)
    cv.circle(noisy, (374, 231), 2, (45, 165, 153), -1)
    assert not m.observe(noisy, 0.08, shot, [])


def test_lone_tennis_colour_spot_never_starts_a_flight_far_from_a_player():
    cfg, shot = setup("tennis", colors=[])
    img = blank()
    a = person(shot, 1, 6, 1, img)
    rows = People(cfg).update(img, 0, shot, [a])
    candidate = Box("ball", (515, 276, 519, 280), 0.38, "motion")
    tracker = BallTracker(cfg)
    assert tracker.update(img, 0, shot, [candidate], rows) is None
    x, y = a.center
    near = Box("ball", (x + 12, y, x + 16, y + 4), 0.36, "motion")
    assert tracker.update(img, 0.1, shot, [near], rows) == near
    mid = Box("ball", (x + 60, y, x + 64, y + 4), 0.35, "motion")
    assert tracker.update(img, 0.15, shot, [mid], rows) == mid


def test_white_motion_ball_on_red_court_survives_a_repeated_encoded_frame_but_not_a_static_fixture():
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[])
    bgr = (109, 93, 157)
    base = np.full((620, 1000, 3), bgr, np.uint8)
    p = person(shot, 2, 5, 1, base)
    cv.line(base, (191, 330), (784, 330), (239, 239, 249), 3)
    cv.circle(base, (444, 220), 3, (222, 238, 255), -1)
    rows = People(cfg).update(base, 0, shot, [p])
    m = Motion(cfg)
    assert not m.observe(base, 0, shot, rows)
    seen = base.copy()
    cv.ellipse(seen, (426, 300), (4, 2), 38, 0, 360, (213, 219, 254), -1)
    for t in [0.017, 0.034]:
        found = m.observe(seen, t, shot, rows)
        assert len(found) == 1
        assert found[0].center == pytest.approx((426, 300), abs=1.5)
    assert not m.observe(seen, 0.25, shot, rows)
    assert not m.observe(base, 0.27, shot, rows)


def test_a_white_line_exposed_by_a_cut_or_panning_cannot_trigger_a_flight():
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[])
    img = np.full((620, 1000, 3), (105, 98, 149), np.uint8)
    cv.line(img, (310, 242), (481, 357), (245, 241, 254), 2)
    box = person(shot, 1, 6, 1, img)
    rows = People(cfg).update(img, 0, shot, [box])
    m = Motion(cfg)
    m.observe(img, 0, shot, rows)
    after = np.roll(img, 2, axis=1)
    cv.line(after, (637, 210), (637, 420), (240, 252, 245), 3)
    assert not m.observe(after, 0.033, shot, rows)
    cv.circle(after, (380, 302), 4, (230, 212, 248), -1)
    shot.scene += 1
    assert not m.observe(after, 0.05, shot, rows)


def test_short_coherent_flight_can_establish_itself_mid_court_without_a_racket_visible():
    cfg, shot = setup("tennis", colors=[])
    img = blank()
    p = person(shot, 1, 6, 1, img)
    rows = People(cfg).update(img, 0, shot, [p])

    def point(x, y):
        return Box("ball", (x - 2, y - 2, x + 2, y + 2), 0.38, "motion")

    tr = BallTracker(cfg)
    assert tr.update(img, 0, shot, [point(412, 294)], rows) is None
    assert tr.update(img, 0.04, shot, [point(439, 303)], rows) is None
    hit = point(466, 313)
    assert tr.update(img, 0.08, shot, [hit, point(562, 166)], rows) == hit
    shot.scene += 1
    assert tr.update(img, 0.12, shot, [point(492, 321)], rows) is None
    assert tr.update(img, 0.16, shot, [point(492, 321)], rows) is None
    assert tr.update(img, 0.20, shot, [point(492, 321)], rows) is None


def test_a_static_false_network_hit_cannot_keep_the_tracker_locked_while_a_real_flight_moves():
    cfg, shot = setup("tennis", colors=[])
    img = blank()
    people = People(cfg).update(img, 0, shot, [person(shot, 3, 6, 1, img)])
    tr = BallTracker(cfg)
    fake = Box("ball", (557, 232, 561, 236), 0.81, "tennis")
    for i in range(20):
        actual = Box(
            "ball",
            (309 + 12 * i, 330 + 2 * i, 313 + 12 * i, 334 + 2 * i),
            0.29,
            "tennis",
        )
        found = tr.update(
            img, i * 0.025, shot, [fake, actual] if i >= 6 else [fake], people
        )
        if i >= 10:
            assert found == actual
    # A weak network response at a remote position is not a continuation.
    wrong = Box("ball", (610, 395, 615, 400), 0.07, "tennis")
    assert tr.update(img, 0.5, shot, [wrong], people) is None


def test_idle_tennis_candidate_on_ad_board_cannot_suppress_a_sustained_flight_for_an_entire_second():
    cfg, shot = setup("tennis", colors=[])
    image = blank()
    tr = BallTracker(cfg)
    ad = Box("ball", (432, 150, 436, 154), 0.68, "tennis")
    for i in range(40):
        sample = tr.update(image, i / 60, shot, [ad], [])
        if i >= 8:
            assert sample is None
    # After a short loss the first real observations should be allowed to restart.
    new = Box("ball", (589, 400, 593, 404), 0.49, "tennis")
    assert tr.update(image, 0.7, shot, [ad, new], []) == new


def test_repeated_frames_must_not_extend_an_old_white_dot_when_another_offer_arrives():
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[])
    base = np.full((620, 1000, 3), (109, 93, 157), np.uint8)
    p = person(shot, 3, 6, 1, base)
    rows = People(cfg).update(base, 0, shot, [p])
    m = Motion(cfg)
    m.observe(base, 0, shot, rows)
    for i in range(1, 7):
        cv.circle(base, (430 + i * 23, 245), 3, (213, 228, 252), -1)
        found = m.observe(base, i / 60, shot, rows)
        assert found
    assert all(q.center[0] > 510 for q in found)


def test_ground_plane_outliers_cannot_restart_motion_track_on_far_end_spectator_lights():
    cfg = Settings.from_dict(
        {
            "sport": "tennis",
            "anchors": [[0.19, 0.70], [0.37, 0.29], [0.635, 0.29], [0.81, 0.70]],
        }
    )
    plane = Geometry(cfg, 1920, 1080)
    shot = Shot("play", 1, plane)
    frame = np.full((1080, 1920, 3), 100, np.uint8)
    rows = People(cfg).update(
        frame, 0, shot, [Box("person", (944, 229, 994, 314), 0.9, "rtmo")]
    )
    tr = BallTracker(cfg)
    assert len(rows) == 1
    for i in range(5):
        x, y = 230 + i * 8, 160 + i
        box = Box("ball", (x - 2, y - 2, x + 2, y + 2), 0.38, "motion")
        assert tr.update(frame, i * 0.025, shot, [box], rows) is None


@pytest.mark.parametrize("bgr", [(240, 235, 229), (40, 248, 225)])
def test_camera_motion_does_not_move_a_scoreboard_but_keeps_real_tennis_ball(bgr):
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[], camera="follow")
    base = np.full((620, 1000, 3), (97, 76, 149), np.uint8)
    p = person(shot, 3, 6, 1, base)
    rows = People(cfg).update(base, 0, shot, [p])
    cv.circle(base, (355, 265), 3, bgr, -1)
    m = Motion(cfg)
    m.observe(base, 0, shot, rows)
    shot.step = np.array([[1.0, 0.0, -9.0], [0.0, 1.0, -3.0], [0.0, 0.0, 1.0]])
    changed = base.copy()
    cv.circle(changed, (355, 265), 3, tuple(v - 4 for v in bgr), -1)
    cv.circle(changed, (530, 254), 3, bgr, -1)
    seen = m.observe(changed, 1 / 30, shot, rows)
    assert len(seen) == 1
    assert seen[0].center == pytest.approx((530, 254), abs=1)


def test_shadow_crossing_a_white_baseline_does_not_release_a_tennis_ball():
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[])
    b = np.full((620, 1000, 3), (120, 95, 60), np.uint8)
    pl = People(cfg).update(b, 0, shot, [person(shot, 3, 6, 1, b)])
    line = (247, 253, 252)
    cv.line(b, (220, 367), (801, 367), line, 3)
    base = b.copy()
    cv.rectangle(base, (453, 363), (457, 374), (86, 78, 53), -1)
    m = Motion(cfg)
    m.observe(base, 0, shot, pl)
    cv.circle(b, (536, 346), 3, line, -1)
    seen = m.observe(b, 0.04, shot, pl)
    assert len(seen) == 1
    assert seen[0].center == pytest.approx((536, 346), abs=1)


def test_luminous_sweatband_inside_player_cannot_start_a_track_but_a_crossing_ball_is_visible():
    cfg, shot = setup("tennis", colors=[])
    image = blank()
    tr = BallTracker(cfg)
    p = person(shot, 3, 6, 1, image)
    pl = People(cfg).update(image, 0, shot, [p])
    x, y = p.center

    def at(u, v, r):
        return Box("ball", (u - r, v - r, u + r, v + r), 0.63, "tennis")

    band = at(x, y - 18, 2)
    assert tr.update(image, 0, shot, [band], pl) is None
    for i in range(1, 5):
        q = at(x - 48 + 12 * i, y, 1.6)
        assert tr.update(image, i * 0.04, shot, [band, q], pl) == q


def test_a_late_white_flicker_on_the_stands_cannot_divert_a_measured_flight():
    cfg, shot = setup("tennis", colors=[])
    image = blank()
    tr = BallTracker(cfg)
    pl = People(cfg).update(image, 0, shot, [person(shot, 2, 7, 1, image)])
    for i in range(4):
        q = Box(
            "ball",
            (330 + 10 * i, 315 + 5 * i, 334 + 10 * i, 319 + 5 * i),
            0.61,
            "tennis",
        )
        assert tr.update(image, i / 60, shot, [q], pl) == q
    # A blob 20px behind the prediction is inside the velocity envelope but
    # cannot be a useful continuation on a steady trajectory in midcourt.
    stray = Box("ball", (351, 323, 355, 327), 0.41, "motion")
    assert tr.update(image, 4 / 60, shot, [stray], pl) is None
    q = Box("ball", (380, 340, 384, 344), 0.36, "motion")
    assert tr.update(image, 5 / 60, shot, [q], pl) == q


@pytest.mark.parametrize("start,step", [((320, 557), (7, 0)), ((64, 170), (5, 1))])
def test_disconnected_bright_objects_in_the_stands_cannot_seed_a_flight(start, step):
    cfg, shot = setup("tennis", colors=[])
    image = blank()
    players = People(cfg).update(image, 0, shot, [person(shot, 19, 4, 1, image)])
    tr = BallTracker(cfg)
    for i in range(6):
        x, y = np.add(start, np.multiply(step, i))
        stray = Box("ball", (x - 2, y - 2, x + 2, y + 2), 0.38, "motion")
        assert tr.update(image, 0.04 * i, shot, [stray], players) is None


def test_high_confidence_compact_ball_can_reappear_in_front_of_a_tennis_player():
    cfg, shot = setup("tennis", colors=[])
    image = blank()
    p = person(shot, 3, 6, 1, image)
    players = People(cfg).update(image, 0, shot, [p])
    x, y = p.center
    q = Box("ball", (x - 1.5, y - 1.5, x + 1.5, y + 1.5), 0.79, "tennis")
    assert BallTracker(cfg).update(image, 0, shot, [q], players) == q


def test_tennis_ball_against_a_light_player_or_sign_can_change_hue_without_getting_greener():
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[], camera="follow")
    base = np.full((620, 1000, 3), (114, 96, 143), np.uint8)
    cv.circle(base, (342, 307), 3, (228, 238, 53), -1)
    p = person(shot, 3, 6, 1, base)
    rows = People(cfg).update(base, 0, shot, [p])
    m = Motion(cfg)
    m.observe(base, 0, shot, rows)
    shot.step = np.array([[1.0, 0.0, -10.0], [0.0, 1.0, -4.0], [0.0, 0.0, 1.0]])
    after = base.copy()
    cv.circle(after, (342, 307), 3, (40, 248, 225), -1)
    assert len(m.observe(after, 0.04, shot, rows)) == 1


def test_camera_motion_white_ball_above_a_line_is_not_part_of_the_line():
    from courts.features import Motion

    cfg, shot = setup("tennis", colors=[])
    base = np.full((620, 1000, 3), (120, 95, 60), np.uint8)
    cv.line(base, (460, 315), (460, 489), (250, 242, 236), 3)
    pl = People(cfg).update(base, 0, shot, [person(shot, 3, 6, 1, base)])
    m = Motion(cfg)
    m.observe(base, 0, shot, pl)
    new = base.copy()
    cv.circle(new, (460, 305), 3, (240, 247, 230), -1)
    observed = m.observe(new, 0.04, shot, pl)
    assert len(observed) == 1
    assert observed[0].center == pytest.approx((460, 305), abs=1)


def amber(x, y, q):
    return Box("ball", (x - 4, y - 4, x + 4, y + 4), q, "appearance")


def test_wide_camera_colour_patch_needs_a_confirmed_trajectory():
    cfg, shot = setup()
    b = BallTracker(cfg)
    view = blank()
    assert b.update(view, 0, shot, [amber(320, 215, 0.275)], []) is None
    anchor = amber(250, 201, 0.565)
    assert b.update(view, 0.12, shot, [anchor], []) is anchor
    likely = amber(266, 204, 0.31)
    assert b.update(view, 0.24, shot, [likely], []) is likely
    # The prior must expire even if a weak orange patch is always present.
    for k in range(3, 7):
        picked = b.update(view, 0.12 * k, shot, [amber(270, 204, 0.31)], [])
    assert picked is None
    assert b.update(view, 1.0, shot, [likely], []) is None


def test_a_weak_patch_does_not_hijack_a_measurement_or_restart_after_a_gap():
    cfg, shot = setup()
    b = BallTracker(cfg)
    view = blank()
    b.update(view, 0.0, shot, [amber(250, 201, 0.573)], [])
    bad = amber(440, 215, 0.28)
    keep = amber(263, 205, 0.578)
    assert b.update(view, 0.12, shot, [bad, keep], []) is keep
    assert b.update(view, 0.4, shot, [bad], []) is None
    assert b.update(view, 0.8, shot, [bad], []) is None


def test_higher_appearance_score_has_priority_over_a_slow_false_continuation():
    cfg, shot = setup()
    b = BallTracker(cfg)
    view = blank()
    b.update(view, 0.0, shot, [amber(230, 211, 0.567)], [])
    # At the low sample rate this measurement is well inside the speed gate.
    new = amber(370, 218, 0.577)
    assert b.update(view, 0.12, shot, [amber(231, 208, 0.27), new], []) is new


def test_duplicate_tall_box_does_not_steal_the_track_from_a_running_dribbler():
    cfg, shot = setup(anchors=[])
    tracker = People(cfg)
    image = blank()
    image[:, :] = (52, 69, 216)

    def person_at(u, h, q):
        return Box("person", (u - 39, 320 - h, u + 39, 320), q, "yolox")

    lead = tracker.update(image, 0, shot, [person_at(465, 80, 0.75)])[0].label
    assert (
        tracker.update(image, 0.12, shot, [person_at(491, 142, 0.89)])[0].label == lead
    )
    new = person_at(507, 78, 0.87)
    duplicate = person_at(492, 138, 0.41)
    seen = tracker.update(image, 0.24, shot, [duplicate, new])
    assert [(p.box, p.label) for p in seen] == [(new, lead)]


def test_tight_marking_with_similar_foot_positions_does_not_merge_different_shirts():
    from courts.tracking import Seen

    cfg, shot = setup(anchors=[])
    tracker = People(cfg)
    red = Seen(
        Box("person", (220, 80, 280, 196), 0.88, "yolox"), None, None, 0.8, "A", 0.8
    )
    blue = Seen(
        Box("person", (235, 109, 281, 196), 0.73, "yolox"), None, None, 0.7, "B", 0.74
    )
    tracker._samples = lambda *args: [red, blue]
    assert len(tracker.update(blank(), 0, shot, [])) == 2


def test_fixed_panorama_cross_checks_projection_against_observed_screen_motion():
    from courts.tracking import Seen, Track

    def sample(x, u):
        b = Box("person", (u - 10, 165, u + 10, 220), 0.91, "yolox")
        return Seen(b, (x, 8), None, 0.91, "A", 0.9)

    track = Track(
        "P01",
        0.0,
        np.array([15.0, 8.0]),
        np.array([700, 220]),
        55.0,
        None,
        "A",
        0.9,
        np.zeros(2),
    )
    track.update(sample(15.15, 709), 0.12)
    next_player = sample(15.78, 718)
    other = sample(15.32, 675)
    assert track.cost(other, 0.24, True) < track.cost(next_player, 0.24, True)
    assert track.cost(next_player, 0.24, True, True) < track.cost(
        other, 0.24, True, True
    )


def test_seated_person_by_tennis_post_and_fence_does_not_fill_empty_doubles_slot():
    cfg, shot = setup("tennis", colors=[], match="doubles")
    frame = blank()
    players = [person(shot, 8, 7, team=0), person(shot, 24.5, 5, team=1)]
    outside = person(shot, 11.6, 12.2)
    seated = person(shot, 9, -1.7)
    joints = np.zeros((12, 3), np.float32)
    joints[:, 2] = 0.83
    joints[6:8, 1] = 21
    joints[8:10, 1] = 23
    joints[10:12, 1] = 38
    seated.joints = joints
    official = person(shot, 29.2, 5)
    people = People(cfg).update(frame, 0, shot, [*players, outside, seated, official])
    assert {id(s.box) for s in people} == {id(b) for b in players}
    # The same low pose can be an active, crouching net player *on* court.
    crouch = person(shot, 11.1, 4)
    crouch.joints = joints
    assert len(People(cfg).update(frame, 0, shot, [*players, crouch])) == 3


def test_doubles_pan_recovers_both_players_after_the_whole_end_leaves_the_picture():
    cfg, shot = setup("tennis", colors=[], match="doubles", camera="pan")
    frame = blank()
    people = People(cfg)
    for t in (0, 0.05, 0.10, 0.15):
        both = people.update(frame, t, shot, [person(shot, 9, 5), person(shot, 0, 8)])
    singles = [
        people.update(frame, t, shot, [person(shot, 21, 7)])
        for t in (0.4, 0.8, 1.2, 1.6)
    ]
    assert all(len(p) == 1 and p[0].side == "B" for p in singles)
    returned = people.update(
        frame, 2.23, shot, [person(shot, -2, 3), person(shot, 9.5, 4)]
    )
    assert {p.label for p in returned} == {p.label for p in both}
    assert (
        min(returned, key=lambda p: p.xy[0]).label
        == min(both, key=lambda p: p.xy[0]).label
    )
    assert not {
        p.label for p in people.update(frame, 8.0, shot, [person(shot, 0, 2)])
    } & {p.label for p in both}


def test_doubles_pan_ignores_new_standing_line_staff_and_near_duplicate_pose():
    cfg, shot = setup("tennis", colors=[], match="doubles", camera="pan")
    frame = blank()
    people = People(cfg)
    players = [person(shot, 0.2, 6), person(shot, 15.2, 4)]
    others = [person(shot, 8.8, -1.5), person(shot, 28.28, 4), person(shot, 15.3, 4.12)]
    samples = people.update(frame, 0, shot, [*players, *others])
    assert len(samples) == 2 and {id(p.box) for p in samples} == {
        id(p) for p in players
    }
    # The same depth is a possible position for a moving, tracked player.
    people = People(cfg)
    for i in range(9):
        assert (
            len(people.update(frame, i * 0.1, shot, [person(shot, 24 + i * 0.6, 4)]))
            == 1
        )


def test_far_end_player_gets_same_identity_despite_noisy_feet_in_foreshortened_pan():
    cfg, shot = setup("tennis", colors=[], match="doubles", camera="pan")

    # A roughly 9 px ankle discrepancy at the far end appears as a 1.3 m shift.
    class FarEnd:
        def field(self, xy):
            return (xy[0] / 7, xy[1] / 24)

        def pixel(self, xy):
            return (xy[0] * 7, xy[1] * 24)

        def playable(self, xy):
            return True

        def scale(self, xy):
            return 26

    shot = Shot("play", 1, FarEnd())
    people = People(cfg)
    frame = blank()
    seen = [
        people.update(frame, i / 30, shot, [person(shot, x, 3)])[0]
        for i, x in enumerate([23, 23.4, 23, 24.35, 23.3])
    ]
    assert len({p.label for p in seen}) == 1
    jumped = people.update(frame, 0.2, shot, [person(shot, 16, 5)])
    assert jumped and jumped[0].label != seen[-1].label


def test_tennis_crop_does_not_invent_a_fifth_player_from_partial_torso():
    cfg, shot = setup("tennis", colors=[], match="doubles", camera="pan")
    full = person(shot, 10, 5)
    x, y = full.foot
    partial = Box("person", (x - 1, y - 52, x + 15, y - 25), 0.56, "rtmo")
    result = People(cfg).update(blank(), 0.0, shot, [full, partial])
    assert len(result) == 1 and result[0].box is full


def test_oblique_camera_keeps_id_when_feet_land_on_adjacent_rows_during_a_jump():
    cfg = Settings.from_dict(
        {
            "sport": "basketball",
            "camera": "fixed",
            "view": "full",
            "anchors": [[0.26, 0.44], [0.74, 0.44], [0.89, 0.60], [0.11, 0.60]],
            "colors": [],
        }
    )
    shot = Shot("play", 1, Geometry(cfg, 1000, 620))
    tracker = People(cfg)

    def look(t, x, y):
        u, v = shot.plane.pixel((x, y))
        return tracker.update(
            blank(), t, shot, [Box("person", (u - 10, v - 38, u + 10, v), 0.9, "yolox")]
        )[0]

    a = look(0, 15, 4.3)
    assert look(0.067, 15.1, 2.6).label == a.label
    assert look(0.134, 15.2, 4.45).label == a.label
    assert look(0.20, 19, 5).label != a.label


def test_grey_official_in_black_trousers_does_not_take_a_slot_near_the_baseline():
    cfg, shot = setup(colors=["#e5e5e5", "#eabd40"])
    img = blank()
    group = []
    for x, c in [(1.05, 105), (4, 225)]:
        b = person(shot, x, 8, score=0.93)
        a, r, s, v = map(round, b.bounds)
        img[r:v, a:s] = c
        img[r + 22 : v, a:s] = 17
        group.append(b)
    seen = People(cfg).update(img, 0, shot, group)
    assert len(seen) == 1
    assert seen[0].side == "A" and seen[0].xy[0] > 3.5


def test_opposing_jerseys_reappear_in_the_right_order_after_a_screen():
    cfg, shot = setup(colors=["#8390ac", "#ada255"])
    p = People(cfg)

    def see(t, red, blue):
        img = blank()
        boxes = []
        if red is not None:
            boxes.append(person(shot, red, 7, 0, img))
        if blue is not None:
            boxes.append(person(shot, blue, 7, 1, img))
        for b, yellow in zip(
            boxes,
            ([False] if red is not None else []) + ([True] if blue is not None else []),
        ):
            a, r, c, d = map(round, b.bounds)
            img[r:d, a:c] = (86, 159, 172) if yellow else (172, 144, 131)
        return {q.side: q.label for q in p.update(img, t, shot, boxes)}

    start = see(0, 8, 11)
    for i in range(1, 7):
        assert see(0.07 * i, 8 + 0.13 * i, 11 - 0.08 * i) == start
    see(0.49, None, 10.51)
    see(0.56, None, 10.51)
    see(0.63, None, 10.50)
    assert see(0.70, 10.48, None) == {"A": start["A"]}
    see(0.77, 10.39, None)
    see(0.84, 10.35, None)
    assert see(0.91, 10.32, 9.36) == start


def test_similar_shirts_with_different_shorts_keep_identity_when_two_teammates_cross():
    cfg, shot = setup()
    p = People(cfg)

    def look(t, positions):
        frame = blank()
        boxes = []
        for x, cloth in positions:
            box = person(shot, x, 6, 0, frame)
            a, b, c, _ = map(round, box.bounds)
            frame[b + 22 : b + 33, a:c] = cloth
            boxes.append(box)
        seen = p.update(frame, t, shot, boxes)
        return [q.label for q in sorted(seen, key=lambda p: p.xy)]

    for i in range(5):
        before = look(0.067 * i, [(10 + 0.04 * i, 30), (12 - 0.04 * i, 220)])
    assert len(set(before)) == 2
    look(0.37, [])
    look(0.50, [])
    assert look(0.61, [(10.30, 220), (11.70, 30)]) == before[::-1]


def test_shirt_colours_group_the_two_teams_even_when_a_dark_sideline_official_is_visible():
    from courts.tracking import Seen, Uniforms

    cfg, shot = setup(colors=[])
    colors = [
        (159, 125, 111),
        (142, 131, 109),
        (147, 121, 113),
        (168, 116, 154),
        (163, 123, 181),
        (152, 119, 170),
        (68, 133, 114),
    ]
    rows = [
        Seen(person(shot, x + 5, 8), (x + 5, 8), np.array(p, dtype=np.float32), 0.91)
        for x, p in enumerate(colors)
    ]
    Uniforms(cfg).assign(rows)
    assert len({p.side for p in rows[:3]}) == len({p.side for p in rows[3:6]}) == 1
    assert {rows[0].side, rows[3].side} == {"A", "B"}


def test_established_player_can_return_at_the_same_sideline_but_does_not_move_while_absent():
    cfg, shot = setup()
    p = People(cfg)

    def step(t, x, y):
        img = blank()
        return p.update(img, t, shot, [person(shot, x, y, 0, img)])

    for i in range(18):
        prev = step(i / 10, 19 + 0.04 * i, 13.8 + 0.062 * i)[0]
    for i in range(18, 52):
        assert p.update(blank(), i / 10, shot, []) == []
    assert step(5.2, 17.6, 14.2)[0].label == prev.label
    assert step(8.6, 4.6, 14.1)[0].label != prev.label


def test_reappearing_sideline_box_does_not_hijack_an_absent_guard():
    cfg, shot = setup()
    p = People(cfg)
    for i in range(6):
        guard = p.update(blank(), i * 0.07, shot, [person(shot, 6, 2.2)])[0]
    # The same-colour seated spectator enters the detector's proposal set
    # after the player's disappearance, inside the usual motion gate.
    u, v = shot.plane.pixel((6.4, 0.25))
    seated = Box("person", (u - 13, v - 34, u + 13, v), 0.41, "yolox")
    assert p.update(blank(), 0.92, shot, [seated]) == []
    assert (
        p.update(blank(), 1.04, shot, [person(shot, 6.5, 2.0)])[0].label == guard.label
    )


def test_sideline_seats_are_not_a_new_track_but_a_moving_inbounder_can_crouch():
    cfg, shot = setup()
    p = People(cfg)
    u, v = shot.plane.pixel((12, 1.4))
    crouch = Box("person", (u - 12, v - 32, u + 12, v), 0.77, "yolox")
    assert p.update(blank(), 0, shot, [crouch]) == []
    player = p.update(blank(), 0.07, shot, [person(shot, 12, 1.45)])[0]
    assert p.update(blank(), 0.14, shot, [crouch])[0].label == player.label


def test_new_uncertain_sideline_track_cannot_displace_an_established_ten():
    cfg, shot = setup()
    p = People(cfg)
    idle = [person(shot, 3 + 2 * j, 6 + j % 2) for j in range(10)]
    for i in range(6):
        ten = p.update(blank(), i * 0.07, shot, idle)
    assert len(ten) == 10
    official = person(shot, 18, 1.35, score=0.73)
    others = p.update(blank(), 0.42, shot, [*idle[:-1], official])
    assert len(others) == 9
    # The same geometry alone does not prevent a new player from entering.
    assert len(People(cfg).update(blank(), 0.42, shot, [official])) == 1
    returned = p.update(blank(), 0.49, shot, idle)
    assert {r.label for r in returned} == {r.label for r in ten}
