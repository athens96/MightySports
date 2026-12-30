"""Detect a fast diagonal broadcast wipe, not the meaning of the next scene."""

import cv2 as cv
import numpy as np


def diagonal(bgr):
    """Votes for x+y and x-y lines on a small 16:9 grid, in either direction."""
    gray = cv.cvtColor(bgr, cv.COLOR_BGR2GRAY)
    x = cv.Sobel(gray, cv.CV_16S, 1, 0)
    y = cv.Sobel(gray, cv.CV_16S, 0, 1)
    strength = np.abs(x) + np.abs(y)
    row, col = np.nonzero((strength > 180) & (np.abs(np.abs(x)-np.abs(y)) < .29*strength))
    same_sign = (x[row, col] > 0) == (y[row, col] > 0)
    # Adjacent bins accept a two-pixel antialiased edge.
    axis = col + np.where(same_sign, row, 300 + 107 - row)
    votes = np.bincount(axis, minlength=600).reshape(2, 300)
    lines = votes[:, :-1] + votes[:, 1:]
    which, offset = divmod(int(lines.argmax()), 299)
    return int(lines[which, offset]), which, offset, float(gray[47:61, 89:103].std())


class DiagonalWipe:
    """Confirm the sweep only once, on the first later frame showing a centre graphic."""

    def __init__(self):
        self.reset()

    def reset(self):
        self.edge = None
        self.candidate = None
        self.previous = None
        self.last = -100.0

    def observe(self, bgr, t):
        if self.previous is not None and not 0 < t - self.previous <= .4:
            self.reset()
        self.previous = t
        if t - self.last < 1:
            return False
        thumb = cv.resize(bgr, (192, 108), interpolation=cv.INTER_AREA)
        strength, slope, offset, contrast = diagonal(thumb)
        if self.candidate is not None:
            if t - self.candidate >= .46:
                self.candidate = None
            elif contrast >= 42 and (strength < 70 or abs(offset-149) > 20):
                # A white stripe passing through the centre cannot also
                # serve as the separate, high-contrast graphic.
                self.last = t
                self.candidate = self.edge = None
                return True
        if strength >= 70:
            if self.edge is not None:
                previous, count, direction, start = self.edge
                span = t - previous
                if (0 < span < .3 and slope == direction and max(strength, count) >= 88
                        and min(offset, start) < 166 and max(offset, start) > 134
                        and 230 < abs(offset - start) / span < 880):
                    self.candidate = t
            self.edge = t, strength, slope, offset
        return False
