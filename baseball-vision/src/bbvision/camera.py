"""Pinhole camera in OpenCV convention (x right, y down, z forward) over the field frame.

R, t map field points to camera coordinates: X_cam = R @ X_field + t.
"""

from dataclasses import dataclass

import numpy as np

BLENDER_SENSOR_WIDTH_MM = 36.0


@dataclass
class Camera:
    name: str
    width: int
    height: int
    fx: float
    fy: float
    cx: float
    cy: float
    R: np.ndarray
    t: np.ndarray

    @property
    def K(self):
        return np.array([[self.fx, 0, self.cx], [0, self.fy, self.cy], [0, 0, 1.0]])

    @property
    def P(self):
        return self.K @ np.hstack([self.R, self.t[:, None]])

    @property
    def center(self):
        return -self.R.T @ self.t

    def project(self, points):
        """Field points (N,3) -> pixels (N,2) and depth along the optical axis (N,)."""
        cam = np.atleast_2d(points) @ self.R.T + self.t
        uv = cam[:, :2] / cam[:, 2:3]
        return uv * [self.fx, self.fy] + [self.cx, self.cy], cam[:, 2]

    def in_view(self, uv, depth, margin=0):
        return (depth > 0) & (uv[:, 0] >= -margin) & (uv[:, 0] < self.width + margin) \
            & (uv[:, 1] >= -margin) & (uv[:, 1] < self.height + margin)

    @classmethod
    def look_at(cls, name, position, target, width=1920, height=1080, hfov_deg=None, fx=None, up=(0, 0, 1)):
        position, target = np.asarray(position, float), np.asarray(target, float)
        if fx is None:
            fx = width / 2 / np.tan(np.radians(hfov_deg) / 2)
        z = target - position
        z /= np.linalg.norm(z)
        x = np.cross(z, up)
        x /= np.linalg.norm(x)
        y = np.cross(z, x)  # image down
        R = np.stack([x, y, z])
        return cls(name, width, height, fx, fx, width / 2, height / 2, R, -R @ position)

    def to_dict(self):
        return {'name': self.name, 'width': self.width, 'height': self.height,
                'fx': self.fx, 'fy': self.fy, 'cx': self.cx, 'cy': self.cy,
                'R': self.R.tolist(), 't': self.t.tolist()}

    @classmethod
    def from_dict(cls, d):
        return cls(d['name'], d['width'], d['height'], d['fx'], d['fy'], d['cx'], d['cy'],
                   np.array(d['R'], float), np.array(d['t'], float))

    def blender_params(self):
        """Location, camera-to-world rotation (Blender camera looks down -Z, up +Y), lens and shift."""
        rot = self.R.T @ np.diag([1.0, -1.0, -1.0])
        return {
            'location': self.center.tolist(),
            'rotation_matrix': rot.tolist(),
            'lens_mm': self.fx * BLENDER_SENSOR_WIDTH_MM / self.width,
            'sensor_width_mm': BLENDER_SENSOR_WIDTH_MM,
            'shift_x': (self.width / 2 - self.cx) / self.width,
            'shift_y': (self.cy - self.height / 2) / self.width,
        }
