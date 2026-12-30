"""Projection validity, camera following and separation across a broadcast cut."""

import cv2 as cv
import numpy as np
import pytest

from courts.geometry import CourtCamera, Geometry, Settings, court_shapes


def cfg(**kwargs):
    return Settings.from_dict(
        {
            "sport": "basketball",
            "view": "full",
            "anchors": [[0.2, 0.16], [0.8, 0.16], [0.96, 0.92], [0.04, 0.92]],
            **kwargs,
        }
    )


def test_projection_and_inverse_survive_a_view_from_either_baseline():
    for sport, w, h in (("basketball", 28, 15), ("tennis", 23.77, 10.97)):
        for corners in [
            cfg().anchors,
            [[0.1, 0.88], [0.27, 0.15], [0.73, 0.15], [0.91, 0.88]],
        ]:
            view = cfg(sport=sport, anchors=corners)
            plane = Geometry(view, 1000, 500)
            for xy, ratio in zip(
                ((0, 0), (w, 0), (w, h), (0, h)), corners, strict=True
            ):
                px = ratio[0] * 1000, ratio[1] * 500
                assert plane.field(px) == pytest.approx(xy, abs=1e-4)
                assert plane.pixel(xy) == pytest.approx(px, abs=1e-3)
            middle = plane.pixel((w / 2, h / 2))
            assert plane.field(middle) == pytest.approx((w / 2, h / 2), abs=0.002)
            assert not plane.playable((w + 16, h / 2))
            assert plane.playable((w / 2, h / 2))


def test_tennis_singles_and_service_rectangle_keep_doubles_offsets_in_metres():
    for view, xy in [
        ("singles", (0, 1.37)),
        ("service", (5.485, 1.37)),
        ("serviceLeft", (5.485, 1.37)),
    ]:
        q = Geometry(cfg(sport="tennis", view=view), 1000, 500)
        assert q.field((200, 80)) == pytest.approx(xy, abs=0.001)
    assert court_shapes()["basketball"]["size"] == [28, 15]


@pytest.mark.parametrize(
    "bad",
    [
        {"sport": "baseball"},
        {"sport": "other"},
        {"anchors": [[0, 0]] * 4},
        {"anchors": [[0, 0], [1, 1], [0, 1], [1, 0]]},
        {"anchors": [[0, 0], [1, 0], [1, 1], [0, float("nan")]]},
        {"anchors": [[0, 0], [0.7, 0], [0.4, 0.2], [0, 0.8]]},
        {"anchors": [[0, 0], [3, 0], [1, 1], [0, 1]]},
        {"view": "unknown"},
        {"camera": "jump"},
        {"fps": 0},
        {"fps": True},
        {"mode": "fake"},
        {"colors": ["yellow", "a"]},
        {"colors": ["#E87341", "#E87341"]},
    ],
)
def test_bad_config_is_rejected_before_inference(bad):
    with pytest.raises(ValueError):
        cfg(**bad)


def court_image():
    img = np.full((480, 800, 3), (88, 142, 172), np.uint8)
    rng = np.random.default_rng(3)
    for x, y in rng.integers([35, 32], [735, 428], size=(135, 2)):
        cv.circle(img, (int(x), int(y)), 3, (255, 255, 255), -1)
    return img


def test_camera_tracks_a_pan_then_treats_a_cut_as_a_new_scene_until_realigned():
    g = CourtCamera(cfg(camera="follow"))
    img = court_image()
    a = g.update(img, 0)
    assert a.status == "play" and a.plane
    base = a.plane.field((370, 300))
    moved = cv.warpAffine(
        img, np.array([[1.0, 0.0, 16.0], [0.0, 1.0, -8.0]]), (800, 480)
    )
    b = g.update(moved, 0.1)
    assert b.scene == a.scene
    assert b.plane.field((386, 292)) == pytest.approx(base, abs=0.15)
    ad = g.update(np.zeros_like(moved), 0.2)
    assert ad.status == "off" and ad.plane is None
    broken = g.update(
        np.random.default_rng(10).integers(0, 255, img.shape, dtype=np.uint8), 0.3
    )
    assert broken.status != "play" and broken.plane is None
    valid = g.update(img, 0.4)
    assert valid.scene != b.scene
    assert valid.plane.field((370, 300)) == pytest.approx(base, abs=0.15)


def test_unmapped_video_never_makes_a_fake_ground_position_and_samples_are_ordered():
    camera = CourtCamera(Settings.from_dict({"sport": "tennis"}))
    img = court_image()
    item = camera.update(img, 0)
    assert item.plane is None and item.status == "unmapped"
    with pytest.raises(ValueError):
        camera.update(img, 0)
    with pytest.raises(ValueError):
        camera.update(img, float("nan"))


def test_a_time_gap_resets_tracks_even_when_the_view_is_static():
    camera = CourtCamera(cfg(camera="fixed"))
    img = court_image()
    a = camera.update(img, 1)
    b = camera.update(img.copy(), 1.1)
    c = camera.update(img, 2.2)
    assert b.scene == a.scene and c.scene != b.scene
    assert c.status == "play"


def test_deep_singles_region_uses_the_baseline_and_service_line():
    left = Geometry(cfg(sport="tennis", view="leftBack"), 1000, 500)
    right = Geometry(cfg(sport="tennis", view="rightBack"), 1000, 500)
    assert left.field((800, 80)) == pytest.approx((5.485, 1.37), abs=0.002)
    assert right.field((200, 80)) == pytest.approx((18.285, 1.37), abs=0.002)


@pytest.mark.parametrize("reverse", [False, True])
def test_end_on_perspective_supplies_a_stable_far_baseline_region_with_either_orientation(
    reverse,
):
    anchors = [[0.19, 0.70], [0.37, 0.29], [0.635, 0.29], [0.81, 0.70]]
    if reverse:
        anchors = anchors[2:] + anchors[:2]
    plane = Geometry(cfg(sport="tennis", anchors=anchors), 1920, 1080)
    left, top, right, bottom, sign = plane.distant_end()
    assert sign == (-1 if reverse else 1)
    assert 460 < right - left < 840
    for x in [0, 4, -5]:
        point = (x if reverse else 23.77 - x, 5.48)
        x, y = plane.pixel(point)
        assert left < x < right
        assert top < y - 1.86 * plane.scale(point) < y < bottom
    flat = Geometry(cfg(sport="tennis"), 1920, 1080)
    assert flat.distant_end() is None
