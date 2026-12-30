"""Exploratory cross-team transfer, evaluated only on clubs absent from the reference pool."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass

import numpy as np
from scipy.optimize import linear_sum_assignment

from role_source import Period, require

# Order is row (defence first), then ascending screen y when attacking to the right.
PROXY = {k: tuple(v.split()) for k, v in {
    "433": "LB LCB RCB RB LCM CDM RCM LM CF RM",
    "442": "LB LCB RCB RB LM LCM RCM RM LCF RCF",
    "4231": "LB LCB RCB RB LDM RDM LM CAM RM CF",
    "343": "LCB CB RCB LWB LCM RCM RWB LM CF RM",
    "352": "LCB CB RCB LWB LCM CDM RCM RWB LCF RCF",
}.items()}


def plurality(values, allow_tie=False):
    counts = Counter(v for v in values if v)
    if not counts:
        return None
    top = max(counts.values())
    tied = [k for k, n in counts.items() if n == top]
    # With allow_tie, values are in ascending order of distance to the query.
    return tied[0] if len(tied) == 1 or allow_tie else None


def proxy(order, formation):
    if not order or formation not in PROXY:
        return {}
    ids = order["assignments"][formation]
    return dict(zip(ids, PROXY[formation], strict=True))


def normalize(points):
    if len(points) != 10:
        return None
    ids = tuple(sorted(points))
    xy = np.array([points[i] for i in ids], dtype=float)
    std = xy.std(axis=0)
    if not np.isfinite(xy).all() or std.min() <= 1e-10:
        return None
    return ids, (xy-xy.mean(axis=0)) / std


@dataclass(frozen=True)
class Library:
    activity: int
    period: int
    club: int
    ids: tuple[int, ...]
    xy: np.ndarray
    formation: str
    roles: dict[int, str | None]


def reference(rows: list[Period], truth, observations):
    books = []
    for row in rows:
        normalized = normalize(row.points)
        if not observations[row.key]["known"] or normalized is None:
            continue
        labels = [truth[m] for m in row.minutes()]
        require(all(v.activity == row.activity and v.club == row.club for v in labels), "training join")
        name = plurality(v.formation for v in labels)
        if not name:
            continue
        ids, xy = normalized
        roles = {i: plurality(v.roles.get(i) for v in labels) for i in ids}
        books.append(Library(row.activity, row.index, row.club, ids, xy, name, roles))
    return books


@dataclass(frozen=True)
class Excluded:
    club: int
    common: str
    records: tuple[Library, ...]


def omit(club, truth, books):
    common = plurality(r.formation for r in truth.values() if r.club != club)
    require(common, "tied training frequency")
    return Excluded(club, common, tuple(b for b in books if b.club != club))


def predict(fold, coordinates, eligible):
    if not eligible:
        return None, {}, []
    target = normalize(coordinates)
    if target is None:
        return None, {}, []
    ids, xy = target
    closest = {}
    for book in fold.records:
        require(book.club != fold.club, "leaking evaluation team")
        distance = np.linalg.norm(xy[:, None] - book.xy[None], axis=2)
        i, j = linear_sum_assignment(distance)
        cost = float(distance[i, j].mean())
        rank = (cost, book.activity, book.period)
        if book.club not in closest or rank < closest[book.club][0]:
            matched = {ids[a]: book.roles[book.ids[b]] for a, b in zip(i, j, strict=True)}
            closest[book.club] = (rank, book.formation, matched, book.club)
    require(len(closest) >= 3, "not enough other teams")
    seats = sorted(closest.values(), key=lambda q: q[0])[:3]
    name = plurality((q[1] for q in seats), True)
    roles = {i: value for i in ids if (value := plurality((q[2].get(i) for q in seats), True))}
    return name, roles, [q[3] for q in seats]

