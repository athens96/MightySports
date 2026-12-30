"""Real-camera calibration (M8): intrinsics from a ChArUco board, extrinsics from field landmarks.

M7 showed calibration is the main error source after sync: 0.05 deg of camera rotation error costs
~1.4 cm of ball position. Field registration therefore uses widely spread landmarks (the bases are
27 m apart) instead of only the plate, and reports the expected accuracy.
"""

import cv2
import numpy as np

from . import field
from .camera import Camera

BASE_DIST = 90 * field.FT
_D = BASE_DIST / np.sqrt(2)
_H = field.PLATE_WIDTH / 2
_RW, _RD = 24 * field.INCH / 2, 6 * field.INCH  # rubber 24 x 6 in

# Field landmarks (field frame, meters). Base positions are the base centers on the ground.
LANDMARKS = {
    'plate_point': (0.0, 0.0, 0.0), 'plate_r_side': (_H, _H, 0.0), 'plate_r_front': (_H, 2 * _H, 0.0),
    'plate_l_front': (-_H, 2 * _H, 0.0), 'plate_l_side': (-_H, _H, 0.0),
    'rubber_front_l': (-_RW, field.RUBBER_Y, field.RUBBER_Z), 'rubber_front_r': (_RW, field.RUBBER_Y, field.RUBBER_Z),
    'rubber_back_l': (-_RW, field.RUBBER_Y + _RD, field.RUBBER_Z), 'rubber_back_r': (_RW, field.RUBBER_Y + _RD, field.RUBBER_Z),
    'first_base': (_D, _D, 0.0), 'second_base': (0.0, 2 * _D, 0.0), 'third_base': (-_D, _D, 0.0),
}
# Batter's boxes (4 x 6 ft, 6 in from the plate, centered on the plate's middle): the only spread-out
# landmarks a narrow broadcast or backstop camera sees besides the plate itself.
_BOX_IN, _BOX_OUT = _H + 6 * field.INCH, _H + 6 * field.INCH + 4 * field.FT
_BOX_Y0, _BOX_Y1 = _H - 3 * field.FT, _H + 3 * field.FT
for _side, _sign in (('r', 1), ('l', -1)):
    for _edge, _x in (('in', _BOX_IN), ('out', _BOX_OUT)):
        for _end, _y in (('back', _BOX_Y0), ('front', _BOX_Y1)):
            LANDMARKS[f'box_{_side}_{_edge}_{_end}'] = (_sign * _x, _y, 0.0)


def charuco_board(squares_x=7, squares_y=5, square_m=0.04, marker_m=0.03, dictionary=cv2.aruco.DICT_5X5_100):
    return cv2.aruco.CharucoBoard((squares_x, squares_y), square_m, marker_m, cv2.aruco.getPredefinedDictionary(dictionary))


def board_image(board, px_per_m=4000, margin_px=60):
    sx, sy = board.getChessboardSize()
    size = (int(sx * board.getSquareLength() * px_per_m) + 2 * margin_px,
            int(sy * board.getSquareLength() * px_per_m) + 2 * margin_px)
    return board.generateImage(size, marginSize=margin_px)


def detect_charuco(image, board):
    """(object_points (N,3), image_points (N,2)) of the detected inner corners, or None."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    corners, ids, _, _ = cv2.aruco.CharucoDetector(board).detectBoard(gray)
    if ids is None or len(ids) < 6:
        return None
    obj = board.getChessboardCorners()[ids.ravel()]
    return obj.astype(np.float32), corners.reshape(-1, 2).astype(np.float32)


def calibrate_intrinsics(views, image_size):
    """views: list of (object_points, image_points) from detect_charuco. Returns (K, dist, rms_px)."""
    obj = [v[0].astype(np.float32) for v in views]
    img = [v[1].astype(np.float32) for v in views]
    rms, K, dist, _, _ = cv2.calibrateCamera(obj, img, image_size, None, None)
    return K, dist.ravel(), rms


def register_field(K, image_points, name='camera', width=1920, height=1080, dist=None):
    """Camera pose from clicked/detected field landmarks: image_points = {landmark name: (u, v)}."""
    names = [n for n in image_points if n in LANDMARKS]
    if len(names) < 6:
        raise ValueError('need at least 6 landmarks')
    obj = np.array([LANDMARKS[n] for n in names], np.float64)
    img = np.array([image_points[n] for n in names], np.float64)
    ok, rvec, tvec = cv2.solvePnP(obj, img, K, dist, flags=cv2.SOLVEPNP_SQPNP)
    rvec, tvec = cv2.solvePnPRefineLM(obj, img, K, dist, rvec, tvec)
    R = cv2.Rodrigues(rvec)[0]
    cam = Camera(name, width, height, K[0, 0], K[1, 1], K[0, 2], K[1, 2], R, tvec.ravel())
    err = np.linalg.norm(cam.project(obj)[0] - img, axis=1)
    return cam, float(np.sqrt((err**2).mean()))


def rotation_error_deg(R_a, R_b):
    c = (np.trace(R_a.T @ R_b) - 1) / 2
    return float(np.degrees(np.arccos(np.clip(c, -1, 1))))
