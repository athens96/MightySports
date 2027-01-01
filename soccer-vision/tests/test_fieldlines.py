"""Field-line calibration under biased centre-circle landmarks and camera motion."""

import cv2 as cv
import numpy as np

from football.camera import Camera
from football.net import Detection
from football.pitch import POINTS, project


class Pitch:
    interval = 0.7

    def __init__(self, width=1280, pan=0.0, lines=True, focal=1.45):
        # Pinhole with an optical centre 12 m above the sideline.
        height = round(width * 9 / 16)
        eye = np.array([52.5, 88.0, 12.0])
        a = np.array([52.5 + pan, 34.0, 0.0]) - eye
        a /= np.linalg.norm(a)
        r = np.array([-a[1], a[0], 0.0])
        r /= np.linalg.norm(r)
        basis = np.stack((r, np.cross(a, r), a))
        # Down is the positive image axis.
        basis[1] *= -1
        basis[:2] *= focal * width
        basis[:2] += np.array([[width / 2], [height / 2]]) * basis[2]
        self.plane = np.column_stack((basis[:, :2], -basis @ eye))
        self.img = np.full((height, width, 3), (43, 131, 58), np.uint8)
        if lines:

            def path(points):
                xy = np.int32(project(self.plane, points).round())
                cv.polylines(self.img, [xy], False, (226, 242, 225), 2, cv.LINE_AA)

            path([[0, 0], [105, 0], [105, 68], [0, 68], [0, 0]])
            path([[52.5, 0], [52.5, 68]])
            t = np.linspace(0, 2 * np.pi, 161)
            path(np.column_stack((52.5 + 9.15 * np.cos(t), 34 + 9.15 * np.sin(t))))
        self.coords = np.array([[44, 23], [53, 37], [60, 18], [56, 43], [43, 44], [64, 29], [49, 15]], float)
        self.feet = project(self.plane, self.coords)
        self.people = []
        for xy, (x, y) in zip(self.coords, self.feet, strict=True):
            head = basis @ (np.r_[xy, 1.79] - eye)
            half = (y - head[1] / head[2]) * 0.18
            self.people.append(Detection(np.array([x - half, head[1] / head[2], x + half, y]), "player", 0.9))
        self.key = np.zeros((32, 3), np.float32)
        self.key[:, :2] = project(self.plane, POINTS)
        self.key[[13, 14, 15, 16, 30, 31], 2] = 0.99
        self.key[[30, 31], 0] = width / 2 + (self.key[[30, 31], 0] - width / 2) * 0.74
        self.key[[14, 15], 1] += height * 0.025
        self.key[13, 1] -= height * 0.012

    def landmarks(self, image):
        return 0.98, self.key.copy()

    def error(self, matrix):
        assert matrix is not None
        return np.linalg.norm(project(matrix, self.feet) - self.coords, axis=1)


def test_actual_pitch_lines_correct_squeezed_model_across_resolutions():
    for width in [854, 1280, 1920]:
        pic = Pitch(width)
        fitted = Camera().register(pic, pic.img, 0, pic.people)
        assert max(pic.error(fitted)) < 1.25


def test_bridge_a_short_pan_without_keypoints_but_drop_the_view_on_reset():
    camera = Camera()
    for j in range(8):
        p = Pitch(pan=1.4 * j / 7)
        if j:
            p.key[:] = 0
        camera.step(p.img, 0.1 * j)
        current = camera.register(p, p.img, 0.1 * j, p.people)
        assert np.median(p.error(current)) < 1.5
    camera.reset()
    assert camera.register(p, p.img, 1, p.people) is None


def test_misleading_landmarks_without_matching_lines_do_not_drive_tactics():
    p = Pitch(lines=False)
    assert Camera().register(p, p.img, 0, p.people) is None
    for y in (78, 160, 245, 300, 402, 506):
        cv.line(p.img, (0, y), (1280, y), (248, 248, 248), 2)
    assert Camera().register(p, p.img, 0, p.people) is None


def floodlit_pitch(pan):
    p = Pitch(640, pan=pan, focal=0.80)
    p.key[:, :2] = project(p.plane, POINTS)
    # Glare across midfield leaves less contrast than on the near touchline.
    markings = p.img[:, :, 0] > 85
    p.img[markings] = (75, 165, 88)
    band = slice(126, 234)
    p.img[band] = np.where(markings[band, :, None], [165, 190, 200], [150, 175, 185])
    return p


def test_faint_midfield_reacquires_from_both_directions_without_history():
    for pan in (-5, 5):
        p = floodlit_pitch(pan)
        matrix = Camera().register(p, p.img, 0, p.people)
        assert max(p.error(matrix)) < 1


def test_glare_does_not_authorise_missing_or_conflicting_markings():
    p = floodlit_pitch(5)
    p.key[30, 0] += 85
    assert Camera().register(p, p.img, 0, p.people) is None
    p = floodlit_pitch(5)
    p.img[126:234] = [150, 175, 185]
    assert Camera().register(p, p.img, 0, p.people) is None


def test_faint_lines_need_fresh_evidence_after_a_cut_or_seek():
    p = floodlit_pitch(-5)
    camera = Camera()
    assert camera.register(p, p.img, 0, p.people) is not None
    p.key[:] = 0
    assert max(p.error(camera.register(p, p.img, 0.4, p.people))) < 1
    assert camera.measured == 0.4
    camera.reset()
    assert camera.register(p, p.img, 1, p.people) is None
