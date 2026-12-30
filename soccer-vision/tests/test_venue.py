"""Independent geometry and occlusion checks for low-angle recordings."""

import json
from pathlib import Path
from types import SimpleNamespace

import cv2 as cv
import numpy as np
import pytest

from football.net import Detection
from football.pitch import plausible_scale, project
from football.tracks import Ball, Kits, People, Spare, control, join_fragments
from football.venue import Tripod, directions, fit, ground_matrix, load_profile, orientation

CENTRE = np.array([427.0, 240.0])
FIELD = np.array([102.0, 64.0])
CAM = np.array([2.4, 52.0, 5.1])
POSE = np.array([1211.0, -0.38, 0.11, -0.022])


def pixels(points, pose=POSE):
    coords = (np.array(points) - CAM) @ orientation(pose).T
    return pose[0] * coords[:, :2] / coords[:, 2:] + CENTRE


def person(box, *, conf=0.82, role="player", color=None):
    return Detection(np.asarray(box, float), role, conf, color)


def test_ground_plane_preserves_known_posts_and_ball_contact():
    bases = [[-51, 0, 0], [0, -32, 0], [51, 0, 0], [0, 32, 0]]
    matrix = ground_matrix(POSE, CENTRE, CAM, FIELD)
    pitch = project(matrix, pixels(bases))
    assert np.allclose(pitch, [[0, 34], [52.5, 0], [105, 34], [52.5, 68]])
    ball = pixels([[0, -32, 0.11]])
    assert np.linalg.norm(project(matrix, ball)[0] - pitch[1]) > 1.4
    correction = ground_matrix(POSE, CENTRE, CAM, FIELD, 0.11)
    assert np.allclose(project(correction, ball)[0], pitch[1])


@pytest.mark.parametrize("pose", [POSE, [700, 0.3, 0.12, -0.018], [3100, 0.95, 0.046, 0.012]])
def test_pan_and_zoom_estimation_survives_moving_people(pose):
    rng = np.random.default_rng(68)
    img = rng.uniform([8, 10], [846, 382], (160, 2))
    rays = directions(img, pose, CENTRE)
    # Competing matches have no common rigid relationship.
    dirty = img + rng.normal(0, 0.22, img.shape)
    dirty[:45] = rng.uniform([5, 15], [835, 397], (45, 2))
    fitted, good = fit(rays, dirty - CENTRE, 854)
    assert good[45:].sum() > 107 and good[:45].sum() <= 1
    assert abs(fitted[0] / pose[0] - 1) < 0.002 and np.max(abs(fitted[1:] - pose[1:])) < 0.001


def test_dont_project_empty_or_spatially_ambiguous_matches():
    pixels = np.random.default_rng(42).uniform(0, 48, (28, 2))
    rays = directions(pixels, POSE, CENTRE)
    assert fit(rays[:6], pixels[:6] - CENTRE, 854) is None
    assert fit(rays, pixels - CENTRE, 854) is None


def test_follow_and_reset_do_not_reuse_a_pose_on_a_blank_frame():
    rng = np.random.default_rng(100)
    gray = rng.integers(0, 256, (480, 854), np.uint8)
    profile = {"size": [854, 480], "camera": CAM, "field": FIELD, "region": [0.01, 0.01, 0.99, 0.75]}
    cam = Tripod(profile, [(gray, POSE)])
    assert cam.locate(gray, 1.0) is not None
    pan = POSE + [8, 0.004, 0.001, 0.0]

    def view(p):
        return np.array([[p[0], 0, 427], [0, p[0], 240], [0, 0, 1]]) @ orientation(p)

    image = cv.warpPerspective(gray, view(pan) @ np.linalg.inv(view(POSE)), (854, 480))
    tracked = cam.locate(image, 1.1)
    assert tracked is not None and abs(cam.pose[0] - pan[0]) < 2
    assert np.allclose(project(tracked, pixels([[-19, 0, 0]], pan)), [[32.941, 34]], atol=0.15)
    assert cam.locate(np.zeros_like(image), 1.2) is None
    assert cam.pose is None and cam.previous is None
    assert cam.locate(gray, 2.0) is not None


def test_profile_requires_the_same_source_and_valid_geometry(tmp_path):
    example = Path(__file__).parents[1] / "examples" / "belmont-camera.json"
    video = tmp_path / "clip.mp4"
    video.write_bytes(b"my film")
    profile = json.loads(example.read_text())
    info = {"sampleWidth": 854, "sampleHeight": 480, "duration": profile["duration"]}
    with pytest.raises(ValueError, match="다른 영상"):
        load_profile(example, video, info)
    name = tmp_path / "profile.json"
    profile["bytes"] = video.stat().st_size
    name.write_text(json.dumps(profile))
    assert load_profile(name, video, info)["name"] == profile["name"]
    for k, v in [
        ("duration", float("nan")),
        ("camera", [0, 0, 1]),
        ("references", [[0, 12, 0, 0, 0]]),
        ("region", [0, 0.9, 1, 0.1]),
    ]:
        name.write_text(json.dumps({**profile, k: v}))
        with pytest.raises(ValueError):
            load_profile(name, video, info)


def test_plausible_player_height_uses_local_scale_even_on_perspective_shots():
    points = np.array([[-12, -26, 0], [-22, -7, 0], [-3, 0, 0], [-6, 22, 0]])
    feet = pixels(points)
    heads = pixels(points + [0, 0, 1.78])
    players = [person([x - 8, y0, x + 8, y]) for (x, y), (_, y0) in zip(feet, heads)]
    matrix = ground_matrix(POSE, CENTRE, CAM, FIELD)
    assert plausible_scale(matrix, players)
    for p in players:
        p.box[1] -= 2 * p.h
    assert not plausible_scale(matrix, players)
    assert not plausible_scale(None, players)
    assert not plausible_scale(np.zeros((3, 3)), players)


def test_body_confirmed_across_two_detectors_is_not_two_separate_players():
    torso = person([222, 210, 258, 253], conf=0.32)
    legs = person([236, 242, 257, 281])
    keeper = person([215, 211, 258, 282])
    striker = person([267, 245, 297, 332])
    players = [legs, torso, striker]
    join_fragments(players, [keeper, person([267, 241, 296, 334])])
    assert len(players) == 2 and players[0] is striker and players[1] is keeper
    players = [person([251, 119, 267, 152]), person([272, 114, 292, 148])]
    join_fragments(players, [person([250, 78, 289, 151], conf=0.77)])
    assert len(players) == 1 and players[0].h == 73


@pytest.mark.parametrize("role", ["ref", "keeper", "player"])
def test_no_merge_with_another_full_height_body(role):
    body = person([100, 120, 128, 198], role=role)
    players = [body, person([112, 136, 124, 174])]
    join_fragments(players, [person([99, 116, 129, 198])])
    assert len(players) == 2 and players[0] is body


def test_unusual_colour_by_goal_does_not_give_keeper_a_team_or_ownership():
    kits = Kits(["#6b2035", "#f3f2f0"])
    pink = np.array([162.0, 110.0, 188.0])
    goalkeeper = person([110, 235, 150, 310], color=pink)
    middle = person([495, 235, 535, 310], color=pink)
    players = [goalkeeper, middle]
    kits.observe(players)
    kits.goal_kit(players, np.diag([0.1, 0.1, 1]))
    assert goalkeeper.kind == "keeper" and goalkeeper.side == "?"
    assert middle.kind == "player"
    tracks = People()
    tracks.update(players, np.eye(3), 0, hold_keepers=True)
    for t in [0.1, 0.2, 0.3, 0.4]:
        covered = person(goalkeeper.box)
        covered.side = "H"
        tracks.update([covered], np.eye(3), t, hold_keepers=True)
        assert covered.track == goalkeeper.track
        if t < 0.4:
            assert covered.kind == "keeper" and covered.side == "?"
            assert control([covered], (covered.foot, 0.9, "expert"), None) is None
        else:
            assert covered.kind == "player"


def test_spare_does_not_hide_a_second_optically_confirmed_ball_at_a_boot():
    image = np.zeros((480, 854, 3), np.uint8)
    camera = SimpleNamespace(motion=np.eye(3), matrix=None, gray=image[:, :, 0])
    ball = Ball()
    ball.update([(400, 215, 0.8, "expert")], [], camera, 0, [])
    ball.spares.append(Spare(np.array([360, 195]), 0, 2))
    ball.velocity = np.array([-160.0, 0])

    def crop(img):
        h = img.shape[0]
        return [(h / 2, h / 2, 0.16 if h > 270 else 0.12, "expert"), (h / 2 - 24, h / 2 - 20, 0.7, "expert")]

    choices = [(360, 195, 0.85, "expert")]
    found = ball.zoom(image, crop, choices, camera, 0.1)
    assert found == [(384.0, 215.0, 0.16, "zoom")]
    assert not ball.zoom(image, lambda im: crop(im) if len(im) > 270 else [], choices, camera, 0.1)
    assert not ball.zoom(image, crop, choices, camera, 0.38)
