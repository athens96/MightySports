"""Use a measured four-point plane for the camera, never guess on a flat rectangle."""

import numpy as np
import pytest

from courts.detector import Box
from courts.flight import sightline
from courts.geometry import Geometry, Settings
from courts.session import _ball


def camera(eye=(14.2, 37, 10), focal=1150, roll=0.0, shape=(1920, 1080)):
    w, h = shape

    def unit(p):
        return np.asarray(p) / np.linalg.norm(p)

    direction = unit(np.array([14, 7.5, 0]) - eye)
    right = unit(np.cross(direction, [0, 0, 1]))
    down = np.cross(direction, right)
    right, down = (
        right * np.cos(roll) + down * np.sin(roll),
        down * np.cos(roll) - right * np.sin(roll),
    )

    def pixel(pos):
        v = np.array(pos) - eye
        return np.array([w / 2, h / 2]) + np.array([right @ v, down @ v]) * focal / (
            direction @ v
        )

    cfg = Settings.from_dict(
        {
            "sport": "basketball",
            "view": "full",
            "camera": "fixed",
            "anchors": [
                (pixel((x, y, 0)) / [w, h]).tolist()
                for x, y in [(0, 0), (28, 0), (28, 15), (0, 15)]
            ],
        }
    )
    return Geometry(cfg, w, h), pixel


@pytest.mark.parametrize("eye", [(14.2, 37.0, 10.0), (9, 36, 16), (15, -25, 11)])
def test_basketball_sightline_can_localise_a_raised_ball_with_known_height(eye):
    plane, project = camera(eye, roll=0.035)
    for p in [(2, 2, 0.119), (22, 7.5, 3.12), (14, 12, 1.33)]:
        x, y = project(p)
        observed = _ball(
            Box("ball", (x - 5, y - 5, x + 5, y + 5), 0.76, "hoop"), plane, 1920, 1080
        )
        assert observed.get("ray")
        ray = np.array(observed["ray"])
        assert ray[:3] == pytest.approx(eye, abs=0.003)
        pos = ray[:3] + ray[3:] * (p[2] - ray[2]) / ray[5]
        assert pos == pytest.approx(p, abs=0.004)
        # Preserve old replay coordinates verbatim for analytics and exports.
        assert observed["projection"] == "floor-ray"
        assert (observed["x"], observed["y"]) == pytest.approx(
            plane.field((x, y)), abs=0.001
        )


def test_no_inferred_depth_when_side_perspective_is_ambiguous():
    for vertices in [
        [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
        [[0.1, 0.1], [0.9, 0.1], [0.75, 0.64], [0.08, 0.91]],
    ]:
        cfg = Settings.from_dict(
            {"sport": "basketball", "camera": "fixed", "anchors": vertices}
        )
        assert sightline(Geometry(cfg, 1600, 900), (722, 450)) is None
    assert sightline(None, (0, 0)) is None


def test_same_jersey_runners_preserve_identity_after_four_obscured_detections():
    from courts.geometry import Shot
    from courts.tracking import People

    cfg = Settings.from_dict(
        {
            "sport": "basketball",
            "camera": "fixed",
            "anchors": [[0.15, 0.2], [0.85, 0.2], [0.95, 0.78], [0.05, 0.78]],
            "colors": ["#e2bd47", "#999999"],
        }
    )
    players = People(cfg)
    shot = Shot("play", 1, Geometry(cfg, 960, 540))
    image = np.full((540, 960, 3), (71, 189, 226), np.uint8)

    def box(x, y, size=54, q=0.89):
        return Box("person", (x - 12, y - size, x + 12, y), q, "yolox")

    paths = []
    for i in range(17):
        near = 360 + i * 7
        far = 411 + i * (7 - 51 / 11)
        if i == 9:
            boxes = [box(near, 248, 50, 0.6), box(far + 2, 239, 53, 0.83)]
        elif 10 <= i <= 13:
            boxes = [box(near - 4, 239, 56, 0.81)]
        else:
            boxes = [box(near, 252), box(far, 235)]
        seen = players.update(image, i / 15, shot, boxes)
        paths.append([p.label for p in sorted(seen, key=lambda r: -r.box.foot[1])])
    assert len(paths[0]) == 2
    assert all(row == paths[0] for row in paths[-3:])
    assert all(len(row) == 1 for row in paths[10:14])  # No invented second player.


def test_club_with_a_chromatic_kit_can_use_the_lower_half_when_chest_is_unclear():
    from courts.tracking import Seen, Uniforms

    cfg = Settings.from_dict({"sport": "basketball", "colors": ["#8390ac", "#ada255"]})
    uniforms = Uniforms(cfg)

    def side(upper, lower):
        row = Seen(
            Box("person", (10, 25, 70, 160), 0.95, "yolox"),
            (5, 4),
            np.array([161.0, 128.0, upper]),
            0.91,
            kit=np.array([161.0, 118.0, lower, 119, 0.12]),
        )
        uniforms.assign([row])
        return row.side

    assert side(140, 184) == "B"
    assert side(110, 184) == "A"  # A clear shirt outweighs opposing shorts.
    assert side(140, 251) == "?"  # An unrelated patch stays unassigned.
