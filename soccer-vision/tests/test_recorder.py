import json
import threading
from io import BytesIO
from pathlib import Path

import numpy as np
import pytest

import app
from football.analysis import Pipeline, Repeat, settings
from football.captions import ScoreReader, parse
from football.game import PlayLog, counts
from football.jobs import Store
from football.media import decode, probe
from football.net import Detection
from football.pitch import POINTS, calibrate, field_xy, project
from football.tracks import Ball, Kits, People, control

ROOT = Path(__file__).resolve().parents[1]
VIDEO = ROOT / "web" / "demo.mp4"


def test_score_ocr_distinguishes_clocks_and_captions():
    assert parse(["HOME 2-1 AWAY", "MARÍA DÍAZ 45+3′"], "banner")["minute"] == "45+3'"
    assert parse(["45:30", "BEL 1 0 WAK"], "board")["score"] == [1, 0]
    assert parse(["45:30"], "board") is None
    assert parse(["HALF TIME 1-1"], "banner") is None
    assert parse(["FT 2–1"], "board")["final"]
    assert parse(["EVERTON3-0 OXFORD", "CHLOE KELLY 81'"], "banner")["name"] == "CHLOE KELLY"
    assert parse(["1 - 0"], "board", True)["score"] == [1, 0]
    assert parse(["3 - 9"], "board") is None


def test_score_requires_repeated_input_and_recognises_a_gap():
    s = ScoreReader()

    def seen(t, home, away, name=""):
        line = [f"ALP {home}-{away} BOB", name] if name else [f"ALP {home}-{away} BOB 12:31"]
        s.observe(parse(line, "banner" if name else "board"), t)

    seen(0.1, 0, 0)
    seen(0.2, 0, 0)
    assert not s.events
    seen(1, 0, 0)
    seen(2, 1, 0)
    assert len(s.events) == 1
    seen(4, 1, 0)
    seen(5, 1, 0, "M. RIOS 35'")
    seen(6, 1, 0, "M. RIOS 35'")
    assert len(s.events) == 2
    assert s.events[-1]["t"] == 2 and s.events[-1]["known"] == 4 and s.events[-1]["namedAt"] == 6
    assert s.events[-1]["player"] == "M. RIOS"
    seen(15, 3, 1)
    seen(17, 3, 1)
    assert s.events[-1]["type"] == "score"
    seen(21, 1, 0)
    seen(23, 1, 0)
    assert s.events[-1]["type"] == "check" and s.last == [3, 1]
    assert sum(e["type"] == "goal" for e in s.events) == 1


def test_first_observation_is_not_a_goal_and_a_banner_needs_two_votes():
    r = ScoreReader()
    for t in (1, 2):
        r.observe(parse(["ARS 1-0 WOL", "15:12"], "board"), t)
    assert r.events[0]["type"] == "score"
    reader = ScoreReader()
    a = parse(["CITY 1 - 0 AFC", "SARAH WANG 4'"], "banner")
    for t in (1, 2, 3, 16, 17):
        reader.observe(a, t)
    assert [(e["type"], e["side"], e["player"]) for e in reader.events] == [("goal", "H", "SARAH WANG")]


@pytest.mark.parametrize(
    "bad",
    [
        {"mode": "warp"},
        {"start": 11},
        {"end": -1},
        {"end": 99},
        {"colors": ["red", "blue"]},
        {"home": "same", "away": "same"},
        {"skip": [[5, 2]]},
        {"region": [0.5, 0.5, 0.8, 0.8]},
    ],
)
def test_invalid_settings(bad):
    with pytest.raises(ValueError):
        settings(bad, 10)


def test_landmarks_ground_and_degenerate_camera():
    h = np.float64([[9.0, -1.0, 130.0], [0, 5.0, 85.0], [0, -0.002, 1.0]])
    image = project(h, POINTS)
    key = np.c_[image, np.ones(len(image))].astype(np.float32)
    key[4, :2] = [330, 40]
    back = calibrate(0.98, key, (720, 1280, 3))
    assert np.allclose(project(back, image), POINTS, atol=0.03)
    assert field_xy(back, image[0]) == [0.0, 0.0]
    assert field_xy(back, [0, 10]) == []
    assert calibrate(0.1, key, (720, 1280, 3)) is None
    key[:, 0] = 55
    assert calibrate(0.98, key, (720, 1280, 3)) is None


def test_tracking_preserves_teams_during_pan_but_not_cut():
    kits = Kits(["#0404f0", "#f1ec10"])
    tr = People()

    def line(x):
        pp = [
            Detection(np.array([x, 10.0, x + 10, 34.0]), "player", 0.9, np.array([220, 20, 20])),
            Detection(np.array([x + 50, 10.0, x + 60, 34.0]), "player", 0.93, np.array([27, 230, 215])),
            Detection(np.array([x + 115, 10.0, x + 130, 34.0]), "ref", 0.92, np.array([230, 15, 25])),
        ]
        kits.observe(pp)
        return pp

    p = line(20)
    tr.update(p, np.eye(3), 0)
    assert [s.side for s in p] == ["H", "A", "?"]
    m = np.eye(3)
    m[0, 2] = 60
    q = line(80)[::-1]
    tr.update(q, m, 0.2)
    assert [s.track for s in q] == [3, 2, 1]
    tr.reset()
    tr.update(q, np.eye(3), 0.3)
    assert all(s.track > 3 for s in q)
    assert control(q, (q[0].foot, 0.8, "joint"), None) is None
    assert control(q, (q[2].foot, 0.9, "expert"), None) == q[2].track
    assert control(q, (q[2].foot, 0.1, "flow"), None) is None


def test_blank_image_has_no_play_or_clock():
    class NoNet:
        def people(self, im):
            raise AssertionError("blank samples should be discarded before inference")

    p = Pipeline(settings({"skip": [[2, 3]]}, 10), NoNet())
    frame = np.zeros((240, 400, 3), np.uint8)
    assert p.observe(0, frame)["state"] == "black"
    assert p.observe(2, frame)["state"] == "skip"
    assert not p.read.events


def test_ball_must_have_evidence_and_excludes_scorebug():
    class Still:
        gray = np.zeros((100, 200), np.uint8)
        motion = np.eye(3)
        matrix = None
        before = None

    b = Ball()
    assert b.update([(40, 40, 0.91, "joint")], [], Still, 0, [[0, 0, 45, 60]]) is None
    assert b.update([(44, 37, 0.77, "expert")], [], Still, 0.1, []) is not None
    assert b.update([], [], Still, 0.2, []) is None
    assert b.update([(180, 35, 0.08, "expert")], [], Still, 0.3, []) is None


def instant(t, x, owner, side="H", state="play", scene=1):
    pp = [[owner, side, "player", 30, 40, 45, 81, x, 34.0]] if owner else []
    return {
        "t": t,
        "b": [100, 100, 0.8, "expert", x, 34.0],
        "p": pp,
        "owner": owner,
        "state": state,
        "scene": scene,
        "map": True,
    }


@pytest.mark.parametrize("side,kind", [("H", "pass"), ("A", "turnover")])
def test_two_stable_players_create_one_transfer(side, kind):
    log = PlayLog()
    frames = [
        instant(0, 40, 3),
        instant(0.16, 41, 3),
        instant(0.32, 46, None),
        instant(0.48, 49, 5, side),
        instant(0.64, 50, 5, side),
        instant(0.8, 51, 5, side),
    ]
    for f in frames:
        log.step(f)
    assert len(log.events) == 1 and log.events[0]["type"] == kind
    assert log.events[0]["known"] > log.events[0]["t"]
    assert sum(counts(frames, 6)["possessionSeconds"].values()) == pytest.approx(5 / 6, abs=0.01)


@pytest.mark.parametrize("cut", ["repeat", "black", "skip", "frozen", "off", "close", "scene"])
def test_never_link_across_exclusions(cut):
    log = PlayLog()
    for f in [
        instant(0, 40, 3),
        instant(0.16, 41, 3),
        instant(0.32, 46, None, state="play" if cut == "scene" else cut, scene=3 if cut == "scene" else 1),
        instant(0.48, 49, 5),
        instant(0.64, 50, 5),
    ]:
        log.step(f)
    assert log.events == []


def test_motion_can_find_a_shot_but_cannot_award_a_goal():
    log = PlayLog()
    for i, x in enumerate([79, 80, 84, 90, 96, 101, 106]):
        log.step(instant(i * 0.18, x, 6 if i < 2 else None))
    assert [e["type"] for e in log.events] == ["shot"]


def test_duplicate_sequence_not_a_single_match():
    r = Repeat()
    rng = np.random.default_rng(125)
    a, b = [rng.integers(0, 255, (180, 320), np.uint8) for _ in range(2)]
    assert not r.match(a, 0)
    assert not r.match(b, 0.17)
    assert not r.match(a, 8)
    assert r.match(b, 8.17)


@pytest.mark.skipif(not VIDEO.is_file(), reason="로컬 경기 영상이 필요한 실영상 검사")
def test_video_io_at_original_interval():
    info = probe(VIDEO)
    assert (info["width"], info["height"]) == (960, 540)
    rows = list(decode(VIDEO, info, 4, 7.25, 8.25))
    assert [t for t, _ in rows] == [7.25, 7.5, 7.75, 8.0]
    assert all(frame.shape == (540, 960, 3) for _, frame in rows)
    assert np.mean(abs(rows[0][1].astype(float) - rows[-1][1])) > 5


def test_range_and_file_rules(tmp_path):
    assert app.requested_bytes("bytes=12-19", 50) == (12, 20)
    assert app.requested_bytes("bytes=-7", 50) == (43, 50)
    assert app.requested_bytes("bytes=25-", 50) == (25, 50)
    assert app.requested_bytes("bytes=10-99", 50) == (10, 50)
    for val in ("bytes=50-", "bytes=8-3", "bytes=-0", "bytes=2-8,10-15"):
        assert app.requested_bytes(val, 50) is None
    with pytest.raises(ValueError):
        probe(tmp_path / "test.srt")
    size = VIDEO.stat().st_size if VIDEO.is_file() else 4096
    store = Store(tmp_path)
    with pytest.raises(ValueError):
        store.submit(BytesIO(b"123").read, size, ".mp4", {})
    assert not list(tmp_path.glob("video-*"))
    with pytest.raises(ValueError):
        store.submit(BytesIO(b"").read, size, "/../../bad.mp4", {})


@pytest.mark.skipif(not VIDEO.is_file(), reason="로컬 경기 영상이 필요한 실영상 검사")
def test_clip_matches_continuous_decode_between_source_frames():
    info = probe(VIDEO)
    full = {t: img for t, img in decode(VIDEO, info, 10, 0, 3.5) if t >= 2.9}
    part = dict(decode(VIDEO, info, 10, 2.9, 3.5))
    assert len(full) == 6 and part.keys() == full.keys()
    for t, img in full.items():
        assert np.array_equal(img, part[t]), t


@pytest.mark.skipif(not VIDEO.is_file(), reason="로컬 경기 영상이 필요한 실영상 검사")
def test_partial_progress_resume_stop_keep_only_record(tmp_path):
    entered = threading.Event()
    release = threading.Event()
    second = threading.Event()
    finish = threading.Event()

    def slow(path, cfg, info, progress, proceed, cpu):
        assert path.is_file()
        data = {"frames": [instant(0, 10, 1)], "complete": False, "info": info, "settings": cfg}
        progress(data)
        entered.set()
        release.wait(3)
        assert proceed()
        data["frames"].append(instant(0.25, 11, 1))
        progress(data)
        second.set()
        finish.wait(3)
        assert not proceed()
        return data

    store = Store(tmp_path, analyzer=slow)
    with VIDEO.open("rb") as stream:
        key = store.submit(stream.read, VIDEO.stat().st_size, ".mp4", {"start": 0})
    assert entered.wait(3)
    job = store.job
    job.signal("pause")
    release.set()
    assert not second.wait(0.08)
    assert job.state()["phase"] == "paused"
    assert len(job.state()["record"]["frames"]) == 1
    with pytest.raises(ValueError):
        store.submit(BytesIO(b"").read, 1, ".mp4", {})
    job.signal("resume")
    assert second.wait(3)
    assert job.state(1)["record"]["frames"][0]["t"] == 0.25
    job.signal("stop")
    finish.set()
    job.thread.join(3)
    assert job.phase == "stopped"
    assert store.catalog()["active"] is None
    assert store.catalog()["matches"][0]["id"] == key
    assert len(json.loads((store.reports / (key + ".json")).read_text())["frames"]) == 2
    assert not list(tmp_path.glob("video-*"))


@pytest.mark.skipif(not VIDEO.is_file(), reason="로컬 경기 영상이 필요한 실영상 검사")
def test_failed_inference_is_visible_and_cleans_up(tmp_path):
    def fail(*args, **kwargs):
        raise RuntimeError("모델 파일이 없습니다.")

    store = Store(tmp_path, analyzer=fail)
    with VIDEO.open("rb") as stream:
        store.submit(stream.read, VIDEO.stat().st_size, ".mp4", {})
    store.job.thread.join(3)
    assert store.job.phase == "failed" and "모델" in store.job.error
    assert not list(tmp_path.glob("video-*"))
    assert store.catalog()["matches"] == []


@pytest.mark.skipif(not VIDEO.is_file(), reason="로컬 경기 영상이 필요한 실영상 검사")
def test_real_file_through_store(tmp_path):
    if not all((ROOT / "models" / f"{name}.onnx").exists() for name in ("players", "field")):
        pytest.skip("모델 준비 후 실영상 시험 가능")
    store = Store(tmp_path)
    with VIDEO.open("rb") as stream:
        key = store.submit(
            stream.read,
            VIDEO.stat().st_size,
            ".mp4",
            {"home": "에버턴", "away": "옥스퍼드", "mode": "fast", "start": 12, "end": 16},
        )
    store.job.thread.join(90)
    status = store.job.state()
    assert status["phase"] == "done", status.get("error")
    doc = json.loads((store.reports / (key + ".json")).read_text())
    assert doc["complete"] and doc["summary"]["frames"] == 16
    assert doc["summary"]["play"] >= 12 and doc["summary"]["map"] >= 10
    assert all(f["t"] >= 12 for f in doc["frames"])
    assert any(len(f["p"]) > 9 for f in doc["frames"])
    assert not list(tmp_path.glob("video-*"))
    assert any(e.get("score") == [1, 0] and e["type"] == "goal" for e in doc["events"])


def test_low_contrast_digit_pair():
    import cv2

    from football.scorecells import locate

    img = np.zeros((480, 854, 3), np.uint8)
    img[385:425, 350:400] = [100, 10, 90]
    img[385:425, 400:450] = [200, 200, 200]
    for x, no in ((369, "0"), (419, "1")):
        cv2.putText(img, no, (x, 412), cv2.FONT_HERSHEY_SIMPLEX, 0.53, (255, 255, 255), 2)
    assert len(locate(img)) == 1
    img[385:425, 400:450] = 0
    assert locate(img) == []


def test_ground_registration_needs_uprights_and_crossbar_together():
    import cv2 as cv

    from football.posts import align, find_goal

    image = np.zeros((420, 670, 3), np.uint8)
    white = (246, 246, 246)
    h = np.float64([[0.025, 0.1875, 2 - 180 * 0.025 - 141 * 0.1875], [-0.06, 0, 28 + 0.06 * 180], [0, 0, 1]])
    cv.line(image, (120, 92), (120, 149), white, 3)
    cv.line(image, (240, 78), (240, 133), white, 3)
    assert find_goal(image, h) is None
    cv.line(image, (120, 92), (240, 78), white, 3)
    posts = find_goal(image, h)
    assert posts is not None and posts[2] == 0
    new = align(h, posts)
    assert np.allclose(project(new, posts[0]).mean(axis=0), [0, 34], atol=0.05)
    center = project(np.linalg.inv(h), [[52.5, 34]])
    assert np.allclose(project(new, center), [[52.5, 34]])
    incompatible = h.copy()
    incompatible[0, 2] += 50
    assert find_goal(image, incompatible) is None
    image[70:170, 110:245] = 255
    assert find_goal(image, h) is None


def test_airborne_ball_across_posts_is_a_shot_candidate_even_without_ground_xy():
    log = PlayLog()
    for i, (x, y) in enumerate([(360, 260), (359, 260), (270, 220), (180, 193), (150, 164)]):
        frame = instant(i * 0.2, 24, 7 if i < 2 else None)
        frame["posts"] = [100, 200, 200, 200, 50, 0]
        frame["b"] = [x, y, 0.8, "expert"]
        log.step(frame)
    assert len(log.events) == 1
    shot = log.events[0]
    assert shot["type"] == "shot" and shot["track"] == 7 and shot["source"] == "motion"
    assert "크로스바" in shot["note"]
    assert shot["known"] > shot["t"]


@pytest.mark.parametrize("mode", ["still", "reverse", "blocked", "gap", "no-bar", "different-goal"])
def test_do_not_join_unrelated_observations_near_goal(mode):
    log = PlayLog()
    pts = [(380, 270), (300, 245), (235, 220), (180, 180)]
    if mode == "still":
        pts = [(180, 180)] * 4
    if mode == "reverse":
        pts.reverse()
    for i, (x, y) in enumerate(pts):
        t = i * 0.2 + (1 if mode == "gap" and i > 2 else 0)
        frame = instant(t, 24, None)
        frame["b"] = [x, y, 0.8, "expert"]
        if mode != "no-bar":
            frame["posts"] = [100, 200, 200, 200, 50, 105 if mode == "different-goal" and i > 2 else 0]
        if mode == "blocked" and i == 2:
            frame["state"] = "skip"
        log.step(frame)
    assert not log.events


def test_outside_projected_touchline_is_only_retained_near_visible_goal():
    class Camera:
        gray = np.zeros((480, 820), np.uint8)
        matrix = np.float64([[0.1, 0, -19], [0, 0.1, 0], [0, 0, 1]])
        motion = np.eye(3)
        before = None
        posts = (np.array([[100.0, 200.0], [200.0, 200.0]]), 50, 0)

    camera = Camera()
    b = Ball()
    observed = b.update([(150, 162, 0.85, "expert")], [], camera, 1, [])
    assert observed is not None and field_xy(camera.matrix, [150, 162]) == [-4.0, 16.2]
    assert b.update([(712, 142, 0.75, "expert")], [], camera, 1.1, []) is None
    camera.posts = None
    assert Ball().update([(150, 162, 0.85, "expert")], [], camera, 1, []) is None


def test_team_codes_are_read_only_after_two_votes_and_cup_title_is_not_full_time():
    from football.captions import team_labels

    assert team_labels(["BELMONT WAKEFIELD 1st 20:09"], paired=True) == ["BELMONT", "WAKEFIELD"]
    assert team_labels(["LIVE 45:12 ARS 1-0 WOL"]) == ["ARS", "WOL"]
    assert team_labels(["REPLAY"]) is None
    assert not parse(["CUP FINAL", "ARS 1-0 WOL 29:02"], "board")["final"]
    assert parse(["FULL TIME", "ARS 1:0 WOL"], "ending")["final"]
    reader = ScoreReader()
    for i in range(3):
        reader.observe(parse(["EVERTON 1 - 0 OXFORD", "CHLOE KELLY 10'"], "banner"), i)
        assert reader.teams == (["EVERTON", "OXFORD"] if i else None)


def test_clock_expiry_invites_review_but_never_decides_the_result():
    reader = ScoreReader()
    for i, s in enumerate([14, 11, 8, 5, 2, 0, 0]):
        reader.observe(parse([f"2nd ALA 1-1 BIO 00:{s:02}"], "board"), i * 3)
    assert reader.end_hint["score"] == [1, 1] and reader.end_hint["t"] == 18
    assert reader.full_time is None
    reader.observe(parse(["2nd ALA 1-1 BIO 00:35"], "board"), 21)
    assert reader.end_hint is None


def test_full_screen_graphic_needs_in_game_score_and_multiple_readings():
    def fake(img, use_cls=False):
        return [[[[0, 0], [350, 0], [350, 40], [0, 40]], "ALA 1-0 BIO FULL TIME", 0.96]], 0.0

    reader = ScoreReader(engine=fake)
    im = np.zeros((480, 854, 3), np.uint8)
    reader.ending(im, 0)
    assert not reader.full_time
    reader.observe(parse(["ALA 0-0 BIO 45:00"], "board"), 1)
    reader.observe(parse(["ALA 0-0 BIO 45:01"], "board"), 2)
    for at in [3, 5]:
        reader.ending(im, at)
    assert not reader.full_time
    reader.observe(parse(["ALA 1-0 BIO 85:27"], "board"), 6)
    reader.observe(parse(["ALA 1-0 BIO 85:30"], "board"), 9)
    reader.ending(im, 10)
    assert not reader.full_time
    reader.ending(im, 12)
    reader.ending(im, 14)
    assert reader.full_time["score"] == [1, 0] and reader.full_time["t"] == 12
    assert [e["type"] for e in reader.events] == ["score", "goal"]


@pytest.mark.skipif(not VIDEO.is_file(), reason="로컬 경기 영상이 필요한 실영상 검사")
def test_review_only_links_an_explicit_video_and_matching_record(tmp_path):
    demo = ROOT / "web" / "demo.json"
    review = app.Review(demo, VIDEO)
    assert review.meta["video"] and review.mime == "video/mp4"
    assert review.meta["home"] == "에버턴" and len(review.meta["id"]) == 20
    assert app.Review(demo).movie is None
    assert not app.Review(demo).meta["video"]
    assert "filename" not in review.meta
    with pytest.raises(ValueError):
        app.Review(VIDEO)
    path = tmp_path / "test.json"
    path.write_text("[]")
    with pytest.raises(ValueError):
        app.Review(path)
    record = json.loads(demo.read_text())
    record["info"]["duration"] += 20
    path.write_text(json.dumps(record))
    with pytest.raises(ValueError):
        app.Review(path, VIDEO)


def test_small_ball_support_requires_turf_and_prior_motion_evidence():
    import cv2 as cv

    from football.camera import Camera
    from football.tracks import tiny_motion

    camera = Camera()
    camera.before = np.full((480, 854), 84, np.uint8)
    camera.image = np.full((480, 854, 3), (65, 98, 62), np.uint8)
    camera.image[:, 430:] = 84
    for x in (390, 418, 448):
        cv.circle(camera.image, (x, 245), 3, (212, 228, 210), -1)
    camera.gray = cv.cvtColor(camera.image, cv.COLOR_BGR2GRAY)
    people = [Detection(np.array([411.0, 215.0, 425.0, 250.0]), "player", 0.84)]
    picks = tiny_motion(camera, people, [414, 240], 0.25)
    assert len(picks) == 1 and abs(picks[0][0] - 390) < 1
    ball = Ball()
    assert ball.update([], people, camera, 0, []) is None
    ball.update([(389, 245, 0.7, "expert")], people, camera, 0.25, [])
    decision = ball.update([], people, camera, 0.5, [])
    assert decision and decision[2] == "flow"
    assert control(people, decision, None) is None
    assert ball.update([], people, camera, 1.5, []) is None


def test_shirt_number_is_credited_from_repeated_scorer_captions_only():
    reader = ScoreReader()
    for t, title in enumerate(["M GARCIA 26'", "#18 M GARCIA 26'", "18. M GARCIA 26'"]):
        item = parse(["ALP 1-0 BIO", title], "banner")
        reader.observe(item, t)
        if t == 1:
            assert reader.events[0]["player"] == "M GARCIA"
            assert not reader.events[0]["no"]
    assert reader.events[0]["no"] == "18" and reader.events[0]["numberAt"] == 2
    assert not parse(["ALP 1-0 BIO", "21. F MARTINS (OG) 57'"], "banner")["name"]
    assert parse(["ALP 1-0 BIO", "No. 8 Ana Silva 43'"], "banner")["no"] == "8"


def test_even_short_manual_break_clears_ocr_evidence():
    reader = ScoreReader()
    item = parse(["ALA 1-0 BIO 10:30"], "board")
    reader.observe(item, 0)
    reader.gap(0.3, hard=True)
    reader.observe(item, 0.5)
    assert not reader.events
    reader.observe(item, 1)
    assert reader.events[0]["t"] == 0.5
    with pytest.raises(ValueError):
        settings({"end": 0}, 10)


def test_event_feed_updates_a_late_name_without_recounting_a_goal():
    from io import StringIO

    from tools.analyze import EventFeed

    out = StringIO()
    feed = EventFeed(out)
    event = {"id": "c2", "type": "goal", "score": [1, 0], "t": 5.0, "known": 6.0}
    doc = {"frames": [{"t": 6.0}], "events": [event]}
    feed.update(doc)
    doc["frames"].append({"t": 7.0})
    feed.update(doc)
    event.update(player="NEW NAME", namedAt=8.0)
    doc["frames"].append({"t": 8.0})
    doc["endHint"] = {"t": 8.0, "score": [1, 0]}
    feed.update(doc)
    doc["endHint"] = None
    feed.update(doc)
    rows = [json.loads(line) for line in out.getvalue().splitlines()]
    assert [r["op"] for r in rows] == ["add", "update", "endHint", "endHint"]
    assert "player" not in rows[0]["event"]
    assert rows[1]["event"]["player"] == "NEW NAME"
    assert rows[1]["at"] == 8.0 and rows[1]["event"]["id"] == rows[0]["event"]["id"]
    assert rows[-1]["value"] is None


def test_second_scale_requires_recent_evidence_and_remaps_a_crop():
    from football.camera import Camera

    camera = Camera()
    img = np.zeros((480, 854, 3), np.uint8)
    camera.step(img, 0)
    b = Ball()
    calls = []

    def detector(crop):
        calls.append(crop.shape)
        return [(152, 149, 0.37, "expert"), (151, 151, 0.14, "expert"), (20, 260, 0.80, "expert")]

    assert not b.zoom(img, detector, [], camera, 0)
    b.update([(394, 245, 0.74, "expert")], [], camera, 0, [])
    assert not b.zoom(img, detector, [(390, 245, 0.61, "expert")], camera, 0.16)
    camera.motion[0, 2] = 8
    assert b.zoom(img, detector, [], camera, 0.25) == [(404, 244, 0.37, "zoom")]
    assert not b.zoom(img, detector, [], camera, 0.5)
    assert not b.zoom(np.zeros((720, 1280, 3), np.uint8), detector, [], camera, 0.2)
    assert calls == [(300, 300, 3)]


def test_weak_boot_response_does_not_start_a_ball_track():
    from football.camera import Camera

    c = Camera()
    c.step(np.zeros((480, 854, 3), np.uint8), 0)
    p = Detection(np.array([720.0, 196.0, 735.0, 225.0]), "player", 0.85)
    b = Ball()
    assert b.update([(734, 221, 0.32, "expert")], [p], c, 0, []) is None
    assert b.update([(734, 222, 0.72, "expert")], [p], c, 0.25, []) is not None
    assert b.update([(735, 223, 0.32, "expert")], [p], c, 0.5, []) is not None


def test_static_spare_during_pan_is_not_a_free_kick_or_the_next_ball():
    from football.camera import Camera

    camera = Camera()
    camera.step(np.zeros((480, 854, 3), np.uint8), 0)
    camera.motion[0, 2] = 10
    ball = Ball()
    for i in range(4):
        reserve = (550 + 10 * i, 175, 0.37 if i < 2 else 0.91, "expert")
        observed = 200 + 22 * i
        pos = ball.update([(observed, 191, 0.70, "expert"), reserve], [], camera, i * 0.1, [])
        assert pos and pos[0][0] == observed
    assert ball.update([(590, 175, 0.9, "expert")], [], camera, 0.4, []) is None
    # A single stationary ball must remain visible during the same pan.
    single = Ball()
    for i in range(6):
        x = 170 + 10 * i
        assert single.update([(x, 175, 0.68, "expert")], [], camera, i * 0.1, [])[0][0] == x


def test_goal_detection_with_hidden_pitch_and_clipped_crossbar():
    import cv2 as cv

    from football.posts import Corner, image_goal

    shared = np.full((480, 854, 3), [67, 127, 77], dtype=np.uint8)
    key = np.zeros((32, 3))
    key[:9] = [260, 205, 0.9]

    def frame(left, right, bar=True):
        img = shared.copy()
        for x in (left, right):
            cv.line(img, (x, 54), (x, 137), (255, 254, 253), 4)
        if bar:
            cv.line(img, (left, 54), (right, 54), (255, 254, 253), 4)
        return img

    assert image_goal(frame(128, 321, False), key) is None
    pair = image_goal(frame(128, 321), key)
    assert pair is not None and not isinstance(pair, Corner)
    assert np.allclose(pair[0], [[128, 137], [321, 137]], atol=7)
    corner = image_goal(frame(-35, 162), key)
    assert isinstance(corner, Corner)
    assert abs(corner.x - 162) < 5 and corner.near(180, 130)
    assert image_goal(frame(100, 300), np.zeros((32, 3))) is None
    assert image_goal(frame(-35, 162, False), key) is None


@pytest.mark.parametrize("reverse,missing,expected", [(False, False, 1), (True, False, 0), (False, True, 0)])
def test_one_visible_upright_requires_an_inbound_track(reverse, missing, expected):
    log = PlayLog()
    values = [365, 294, 222, 154, 84]
    for i, x in enumerate(reversed(values) if reverse else values):
        frame = instant(i * 0.1, 0, None)
        if not missing:
            frame["corner"] = [185, 10, 115, 0]
        frame["b"] = [x, 130, 0.46, "expert"]
        log.step(frame)
    assert len(log.events) == expected
    if expected:
        assert log.events[0]["type"] == "shot"
        assert log.events[0]["side"] == "?"


@pytest.mark.parametrize("change", ["toward", "away", "cut", "ground", "gap"])
def test_tight_angle_flight_needs_repeated_motion_toward_goal(change):
    log = PlayLog()
    samples = [(101, 171), (136, 149), (175, 134), (219, 110), (257, 91)]
    for i, (x, y) in enumerate(reversed(samples) if change == "away" else samples):
        frame = instant(i * 0.1 + (0.6 if change == "gap" and i > 1 else 0), 0, None)
        frame["posts"] = [201, 150, 382, 150, 75, 0]
        frame["b"] = [x, 144 if change == "ground" else y, 0.38, "expert"]
        if change == "cut" and i >= 2:
            frame["scene"] = 2
        log.step(frame)
    assert len(log.events) == int(change == "toward")
    assert all(e["type"] == "shot" for e in log.events)


def test_shot_raises_only_the_score_sampling_rate():
    reader = ScoreReader()
    reader.next["board"] = 32
    reader.watch_score(30)
    assert reader.next["board"] < 31 and reader.alert_until > 40
    assert not reader.events and reader.last is None
    off = ScoreReader(enabled=False)
    off.watch_score(30)
    assert off.alert_until < 30


def test_a_conflicting_clipped_goal_rejects_the_ground_projection():
    from football.posts import Corner

    c = Corner(160, 57, 142, 0)
    assert not c.agrees(None)
    good = np.array([[0.05, 0, -8], [0, 0.20, 1.94], [0, 0, 1]])
    assert c.agrees(good)
    wrong = good.copy()
    wrong[1, 2] -= 12
    assert not c.agrees(wrong)
    wrong = good.copy()
    wrong[0, 2] += 22
    assert not c.agrees(wrong)
    assert not Corner(160, 57, 142, 105).agrees(good)


def test_alternate_player_detector_fills_only_supported_gaps_in_a_pan():
    tracks = People()

    def person(x, conf, kind="player"):
        return Detection(np.array([x, 80.0, x + 30, 160.0]), kind, conf)

    first = person(388, 0.8)
    tracks.update([first], np.eye(3), 0)
    keep = person(100, 0.9, "keeper")
    found = person(320, 0.29)
    others = [person(103, 0.96), found, person(650, 0.37), person(602, 0.57)]
    motion = np.eye(3)
    motion[0, 2] = -69
    rows = [keep]
    tracks.supplement(rows, others, motion, 0.1, 480)
    assert len(rows) == 3 and rows[0] is keep and rows[1] is found and rows[2] is others[3]
    tracks.update(rows, motion, 0.1)
    assert found.track == first.track and keep.kind == "keeper"
    old = []
    tracks.supplement(old, [person(320, 0.36)], np.eye(3), 0.48, 480)
    assert old == []


@pytest.mark.parametrize(
    "owners,side",
    [([1, 1, None, None, None], "A"), ([1, None, None, None, None], "?"), ([None, 1, 1, None, None], "?")],
)
def test_a_shooter_can_be_confirmed_one_observation_after_the_start_only_if_already_there(owners, side):
    log = PlayLog()
    for i, (x, track) in enumerate(zip([363, 358, 289, 217, 151], owners)):
        f = instant(i * 0.1, 0, track, "A")
        f["map"] = False
        f["corner"] = [186, 13, 118, 0]
        f["b"] = [x, 148 - i * 5, 0.52, "expert"]
        log.step(f)
    assert len(log.events) == 1
    assert log.events[0]["type"] == "shot"
    assert log.events[0]["side"] == side
    assert log.events[0]["track"] == (1 if side == "A" else None)


def test_vivid_keepers_cannot_be_mapped_to_white_by_brightness():
    def player(rgb):
        return Detection(
            np.array([100.0, 50.0, 125.0, 120.0]),
            "player",
            0.84,
            np.array(list(bytes.fromhex(rgb))[::-1], dtype=float),
        )

    people = [player(c) for c in ("b6fd83", "79c55f", "e4d3df", "75304b")]
    Kits(["#6b2035", "#f3f2f0"]).observe(people)
    assert [p.side for p in people] == ["?", "?", "A", "H"]
    lime = player("b6fd83")
    Kits(["#52be3d", "#eeeeee"]).observe([lime])
    assert lime.side == "H"


def test_recovery_removes_foreground_leg_duplicate_only_at_the_same_baseline():
    def make(x, y, u, v, prob):
        return Detection(np.array([x, y, u, v], float), "player", prob)

    full = make(345, 85, 393, 170, 0.83)
    leg = make(382, 142, 393, 173, 0.31)
    back = make(360, 81, 373, 117, 0.42)
    other = make(390, 133, 411, 172, 0.39)
    people = [full, leg, back, other]
    People().supplement(people, [], np.eye(3), 1, 480)
    assert [p.conf for p in people] == [0.83, 0.42, 0.39]
