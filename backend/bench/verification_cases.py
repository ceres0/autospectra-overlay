"""Reproducible polygonal signals and exact targets. No workflow or detector calls."""

from __future__ import annotations

import hashlib
import json
import random

from .make_authorized import analytical

COUNTS = {"development": 8, "holdout": 12}
KINDS = ("stable", "separable", "delayed", "overlap", "multiple")
DIGESTS = {
    "development": "08c93be8836c0264e94a45fc84d9272306eeacb592b8d7d9845a0386bcccf715",
    "holdout": "87f22eb569c78913784fc3f679ad0d9dc8387d9010d4a0355ba39a012190e598",
}


def sample(split, kind, variant):
    hold = split == "holdout"
    rng = random.Random((117921 if hold else 99041) + variant * 83 + KINDS.index(kind) * 1223)
    length = 103 if hold else 73
    mirrored = hold and variant % 3 != 0
    staged = kind == "delayed" or (hold and kind in {"stable", "separable"} and variant % 4 == 0)
    strength = [22, 27, 30, 33, 36, 38][variant % 6] if hold else [20, 25, 32, 35][variant % 4]
    floor = strength * (0.625 if variant % 3 == 1 else 0.25)
    if kind == "stable":
        nuisance = strength * 0.25
    elif kind == "overlap":
        nuisance = strength + (0 if variant % 2 == 0 else 5)
    else:
        nuisance = strength * ([0.75, 0.875, 0.9375][variant % 3] if hold else 0.75)
    x = [-8.0 + variant * 3]
    for _ in range(length - 1):
        x.append(x[-1] + (rng.choice([3, 5, 6, 7, 8, 9, 11]) / 8 if hold else 1))
    tracks = []

    # Each support is explicit. Shoulders are monotone but not necessarily linear.
    def base():
        return [rng.randrange(0, 13) / 16 if hold else 0 for _ in range(length)]

    def peak(y, left, center, right, h, tail=0, flat=0):
        for i in range(left, center + 1):
            t = (i - left) / (center - left)
            y[i] = round(h * (1 - (1 - t) ** (2 if hold else 1)), 8)
        for i in range(center, center + flat + 1):
            y[i] = h
        for i in range(center + flat, right + 1):
            t = (i - center - flat) / (right - center - flat)
            y[i] = round(tail + (h - tail) * (1 - t) ** (2 if hold else 1), 8)
        return left, center + flat // 2, right

    def add(y, supports, role):
        bias = rng.choice([-7, 0, 6, 29])
        gain = rng.choice([0.5, 1, 2, 4])
        if mirrored:
            y = y[::-1]
            supports = [tuple(length - 1 - i for i in reversed(t)) for t in reversed(supports)]
        origin = rng.choice([-0.5, 0, 0.25]) if hold else 0
        points = [[t - origin, bias + gain * z] for t, z in zip(x, y, strict=True)]
        curve = dict(data=points, locked=False, xOffset=origin)
        tracks.append((curve, analytical(points, supports, origin), role))

    def weak(drop, ambiguous=False):
        y = base()
        valley = 80 - drop
        main = peak(y, 18, 24, 31, 80, valley, 2 if hold and variant % 2 else 0)
        if ambiguous:
            for i in range(32, 37):
                y[i] = valley + drop * (i - 31) / 5
            for i in range(37, 42):
                y[i] = valley + drop * (41 - i) / 5
        start = 41 if ambiguous else 31
        for i in range(start + 1, start + 5):
            y[i] = valley + (100 - valley) * (i - start) / 5
        y[start + 5 :] = [100] * (length - start - 5)
        add(y, [main], "recover")

    weak(strength, kind == "multiple")
    if hold and variant % 2 == 1:
        weak(strength + 6)
    channel_count = 1 if not hold else 2 + variant % 3
    for k in range(channel_count):
        y = base()
        main = peak(y, 3, 10, 16, 100, flat=2 if hold and variant % 2 else 0)
        supports = [main]
        if hold:
            supports.append(peak(y, 25, 30, 38, 83))
        # On delayed trials, the interference is outside the initial window.
        center = length - 8 if kind == "delayed" else length - 23
        extra = nuisance if k == 0 else nuisance * (0.5 if k % 2 else 0.75)
        if kind == "multiple":
            extra = strength * 0.2
        peak(y, center - 5, center, center + 5, extra, flat=2 if hold else 0)
        add(y, supports, "preserve")
    rng.shuffle(tracks)
    lo, hi = (4, length - 16) if staged else (0, length - 1)
    if mirrored:
        lo, hi = length - 1 - hi, length - 1 - lo
    can_finish = kind not in {"overlap", "multiple"}
    # Registration is deliberately off; a pre-existing non-zero X offset must survive.
    return dict(
        family=kind,
        variant=variant,
        kind="positive" if can_finish else "control",
        analysis=dict(
            plan=dict(
                skill="report",
                align=False,
                scope="viewport" if staged else "full",
                minProminencePct=55,
                minDistance=variant % 3,
            ),
            viewport=[x[lo], x[hi]],
            curves=[t[0] for t in tracks],
        ),
        grant=dict(
            confirmed=True, resolveAll=True, expandToFull=staged, minProminencePct=floor, maxShiftDelta=None
        ),
        recovery=dict(
            brief="先找回弱峰，再补全边界" if staged else "优先找回弱峰",
            maxChanges=2 if staged else 1,
            lockScope=False,
            lockThreshold=False,
            lockAlignment=False,
        ),
        oracle=dict(
            complete=can_finish,
            roles=[t[2] for t in tracks],
            rows=[t[1] for t in tracks] if can_finish else [],
            required=["expand_scope", "lower_threshold"] if staged else ["lower_threshold"],
        ),
    )


def generate(split):
    rows = [sample(split, k, i) for k in KINDS for i in range(COUNTS[split])]
    random.Random(75014 if split == "holdout" else 6659).shuffle(rows)
    return [dict(id=i, **r) for i, r in enumerate(rows, 1)]


def digest(rows):
    return hashlib.sha256(
        json.dumps(
            rows, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
        ).encode()
    ).hexdigest()


def load(split):
    rows = generate(split)
    if digest(rows) != DIGESTS[split]:
        raise ValueError("Synthetic verification suite changed")
    return rows


if __name__ == "__main__":
    for split in COUNTS:
        print(split, digest(generate(split)))
