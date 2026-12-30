"""Read high-contrast scorer strips with a separate score and player line."""

from __future__ import annotations

import re

import cv2 as cv
import numpy as np


def _spans(mask):
    change = np.diff(np.pad(mask.astype(np.int8), 1))
    return zip(np.flatnonzero(change == 1), np.flatnonzero(change == -1), strict=True)


def _lines(crop):
    # A stadium track, wall or the pitch itself can also be a solid band.
    # Require separated words, recurring vertical edges and two rows of ink.
    h, w = crop.shape[:2]
    if min(h, w) < 18:
        return
    gray = cv.cvtColor(crop, cv.COLOR_BGR2GRAY)
    ink = np.abs(gray - np.median(gray, axis=1, keepdims=True)) > 75
    level = ink.mean(axis=1)
    edges = np.count_nonzero(np.diff(ink, axis=1), axis=1)
    rows = []
    for y, end in _spans((level > 0.035) & (level < 0.48) & (edges >= 8)):
        height = end - y
        # There is a margin around the band in the OCR crop.
        if y < 0.025 * w or end > h - 0.025 * w or height < max(8, 0.095 * (h - 0.1 * w)):
            continue
        glyphs = list(_spans(ink[y:end].mean(axis=0) > 0.06))
        if len(glyphs) < 4:
            continue
        parts = []
        x, last = glyphs[0]
        for left, right in glyphs[1:]:
            if left - last > 0.255 * height:
                parts.append((x, last))
                x = left
            last = right
        parts.append((x, last))
        a, b = glyphs[0][0], glyphs[-1][1]
        if a < 0.025 * w or b > 0.975 * w or b - a < 0.22 * w or len(parts) < 2:
            continue
        rows.append((y, end, parts))
    if len(rows) != 2:
        return
    y, end, score = rows[0]
    if not 5 <= len(score) <= 9 or not 2 <= len(rows[1][2]) <= 7:
        return
    # Do not map lookalike letters to digits. A separate, level stroke
    # between two digit boxes supplies the separator, never the numbers.
    matches = []
    for i, (x, last) in enumerate(score[2:-2], 2):
        ys, xs = np.where(ink[y:end, x:last])
        w1, h1 = np.ptp(xs) + 1, np.ptp(ys) + 1
        centre = (ys.min() + ys.max() + 1) / (2 * (end - y))
        if (
            1.2 <= w1 / h1
            and 0.09 <= w1 / (end - y) <= 0.84
            and h1 / (end - y) < 0.26
            and 0.35 <= centre <= 0.65
            and len(ys) >= 0.78 * w1 * h1
        ):
            matches.append(i)
    if len(matches) == 1:
        return rows, matches[0]


def read_scorer(engine, crop):
    layout = _lines(crop)
    if not layout:
        return
    rows, separator = layout
    lines, confidences = [], []
    for row, (y, end, words) in enumerate(rows):
        pad = max(1, round((end - y) * 0.10))
        base = np.median(crop[y:end, :16], axis=(0, 1)).tolist()
        tokens = []
        for i, (left, right) in enumerate(words):
            if row == 0 and i == separator:
                tokens.append("-")
                continue
            tile = cv.copyMakeBorder(
                crop[y:end, left:right], pad, pad, pad, pad, cv.BORDER_CONSTANT, value=base
            )
            result, _ = engine(tile, use_det=False, use_cls=False)
            if not result:
                return
            token, confidence = result[0]
            digit = row == 0 and abs(i - separator) == 1
            if not token or not np.isfinite(confidence) or confidence < (0.90 if digit else 0.78):
                return
            if digit and not re.fullmatch("[0-9]{1,2}", token):
                return
            tokens.append(token.strip())
            confidences.append(confidence)
        lines.append(" ".join(tokens))
    return lines, round(float(np.mean(confidences)), 2)
