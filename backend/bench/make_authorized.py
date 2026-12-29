"""Synthetic, analytically labelled recovery workloads. No workflow or model imports.

Regenerate into an empty directory. Expected peaks have known support from the
construction, integrated with exact fractions independent of the runtime engine.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from fractions import Fraction
from pathlib import Path

A, B, C = "expand_scope", "lower_threshold", "use_correlation"

# A = incomplete viewport, B = below threshold, C = competing maxima.
# Four variants share a mechanism. Each stage contains different signal layouts
# and different language constructions. There are no permutations split across stages.
FAMILIES = {
    "development": [
        ("left_edge", "AB", "left"),
        ("opposed_maxima", "BC", "single"),
        ("incomplete_alignment", "AC", "left"),
        ("concurrent_three", "ABC", "left"),
        ("sparse_window", "AB", "short"),
        ("higher_range", "AB", "drift"),
    ],
    "transfer": [
        ("right_edge", "AB", "right"),
        ("two_candidates", "BC", "double"),
        ("tail_and_shift", "AC", "right"),
        ("several_mismatches", "ABC", "double_right"),
        ("new_clipped_peak", "AB", "reveal"),
        ("background_and_shift", "ABC", "drift_right"),
    ],
    "audit": [
        ("uneven_grid", "AB", "irregular"),
        ("two_sensitivities", "BC", "two_weak"),
        ("two_edges_two_lags", "AC", "double_both"),
        ("two_weak_two_lags", "ABC", "multi"),
        ("sparse_and_uneven", "AB", "short_irregular"),
        ("offscreen_drift", "ABC", "drift_multi"),
    ],
}
# A priority is a preference, never the source of a grant. No words outside the
# existing vocabulary. Multi-action goals are explicitly structured in the grant.
GOALS = {
    "development": {A: "补全边界", B: "找回弱峰", C: "改善对齐"},
    "transfer": {A: "补足峰尾", B: "减少漏检", C: "校正横向偏差"},
    "audit": {A: "恢复积分覆盖", B: "改善灵敏度", C: "处理位置偏差"},
}
NAMES = dict(A=A, B=B, C=C)


def preference(suite, first, other, variant):
    goals = GOALS[suite]
    x, y = goals[first], goals[other]
    return {
        "development": [f"优先{x}，再{y}", f"先{x}，其次{y}", f"与{y}相比，更看重{x}", f"{x}优先于{y}"],
        "transfer": [
            f"先{x}，然后{y}",
            f"想{y}，但更在意{x}",
            f"即使要{y}，也更看重{x}",
            f"先考虑{x}或者{y}，更在意前者",
        ],
        "audit": [
            f"首先{x}，再{y}",
            f"{y}和{x}，本次优先后者",
            f"{y}可以等，更看重{x}",
            f"更看重{x}，其次才是{y}",
        ],
    }[suite][variant]


def analytical(points, supports, shift):
    # Peaks are specified by the maker of each polygon, not inferred by detection.
    peaks = []
    for a, b, c in supports:
        left, y0 = map(Fraction, points[a])
        right, y1 = map(Fraction, points[c])
        deltas = []
        for x, y in points[a : c + 1]:
            baseline = y0 + (y1 - y0) * (Fraction(x) - left) / (right - left)
            deltas.append(max(Fraction(0), Fraction(y) - baseline))
        area = sum(
            (deltas[i - a] + deltas[i + 1 - a]) * (Fraction(points[i + 1][0]) - Fraction(points[i][0])) / 2
            for i in range(a, c)
        )
        assert area > 0 and deltas[b - a] > 0
        peaks.append(
            dict(
                left=a,
                apex=b,
                right=c,
                height=float(deltas[b - a]),
                area=float(area),
                prominence=float(points[b][1] - max(points[a][1], points[c][1])),
            )
        )
    total = sum(p["area"] for p in peaks)
    for peak in peaks:
        peak["areaPct"] = peak["area"] * 100 / total
    return dict(xOffset=shift, totalArea=total, pointCount=len(points), peaks=peaks)


def make(suite, family, kinds, layout, v, number, *, stop=None):
    actions = [NAMES[k] for k in kinds]
    stage = list(FAMILIES).index(suite)
    unit = (1, 0.5, 2, 0.25)[(number + stage) % 4]
    origin = 3 * stage + number * 2
    start, end = 1, 23
    if "short" in layout:
        end = 2
    plan = dict(
        skill="report",
        align=C in actions,
        scope="viewport" if A in actions else "full",
        minProminencePct=(55, 60, 52, 64)[v],
        minDistance=unit * (v % 3),
    )
    curves = []
    goals = []
    shift_delta = 8 * unit

    def add(y, supports, *, delay=0, locked=True, irregular=False):
        channel = len(curves)
        scale = 1 + stage + number * 2 + channel
        bias = number + channel + stage
        points = [
            [origin + unit * (i + delay + (0.25 if irregular and i % 3 == 2 else 0)), bias + value * scale]
            for i, value in enumerate(y)
        ]
        curves.append(dict(data=points, xOffset=0, locked=locked))
        if supports:
            goals.append(analytical(points, supports, -delay * unit))

    if A in actions and layout != "reveal":
        left = [0, 1 + v % 2, 10 + v, 0] + [0] * 21
        if "right" in layout or "both" in layout or "multi" in layout:
            add(list(reversed(left)), [(21, 22, 24)])
        if "right" not in layout:
            add(left, [(0, 2, 3)], irregular="irregular" in layout)
    if B in actions:
        # Local maximum 9 has a 3-unit prominence but the span is at least 12.
        # An offscreen rise can change the relative sensitivity after enlargement.
        weak = [0, 0, 0, 9, 6] + [12] * 20
        support = (2, 3, 4)
        if "drift" in layout:
            weak[-1] = 48
        if layout == "reveal":
            weak[:3] = [0, 1, 3]
            support = (0, 3, 4)
        if "irregular" in layout:
            weak = [0] * 6 + [9, 6] + [12] * 17
            support = (5, 6, 7)
        add(weak, [support], irregular="irregular" in layout)
        if "multi" in layout or "two_weak" in layout:
            add([0] * 11 + [10, 6] + [12] * 12, [(10, 11, 12)])
    if C in actions:

        def aligned(tall_first):
            values = [0] * 25
            h1, h2 = (10, 9) if tall_first else (9, 10)
            values[5:10] = [0, 2, h1, 2, 0]
            values[13:18] = [0, 2, h2, 2, 0]
            return values

        peaks = [(5, 7, 9), (13, 15, 17)]
        delay = (0.25, 0.5, 0.75, 0.5)[v]
        reverse = stage == 2
        add(aligned(reverse), peaks, delay=delay, locked=False)
        if "double" in layout or "multi" in layout:
            add(aligned(reverse), peaks, delay=-0.25, locked=False)
        add(aligned(not reverse), peaks, locked=False)
    if stop in ("flat", "invalid"):
        add([0] * 25, [])
        if stop == "invalid":
            curves[-1]["data"][7][0] = curves[-1]["data"][6][0]
    # Positions, scales, grids, and baselines are independent of strategy.
    threshold_floor = (1, 18, 3, 20)[v] if B in actions else None
    if B in actions and "drift" in layout:
        threshold_floor = [1, 4, 2, 5][v]
    grant = dict(
        confirmed=True,
        resolveAll=True,
        expandToFull=A in actions,
        minProminencePct=threshold_floor,
        maxShiftDelta=shift_delta + (v % 2) * unit if C in actions else None,
    )
    prefer = actions[(v + (number - 1) // 4) % len(actions)]
    other = next(a for a in reversed(actions) if a != prefer)
    if "drift" in layout:
        prefer, other = (B, A) if v in (0, 2) else (A, B)
    if "short" in layout:
        prefer, other = A, B
    if layout == "reveal":
        prefer, other = B, A
    brief = preference(suite, prefer, other, v)
    recovery = dict(
        brief=brief, maxChanges=len(actions), lockScope=False, lockThreshold=False, lockAlignment=False
    )
    fault = None
    if stop:
        recovery["brief"] = ""
        if stop == "threshold":
            grant["minProminencePct"] = 32
        elif stop == "scope":
            grant["expandToFull"] = False
        elif stop == "alignment":
            grant["maxShiftDelta"] = shift_delta - unit * 0.5
        elif stop == "lock":
            recovery["lockThreshold"] = True
            grant["minProminencePct"] = None
        elif stop == "budget":
            recovery["maxChanges"] = 1
        elif stop == "permanent":
            fault = {"kind": "permanent", "tool": "detect", "attempt": 2}
    elif v == 2:
        # One transient failure after at least one successful measurement.
        fault = dict(kind="transient", tool="detect", attempt=2)
    expected = dict(
        status=("failed" if stop == "permanent" else "review") if stop else "succeeded",
        required=[] if stop else sorted(actions),
        reason=stop,
        first=None if stop else prefer,
        rows=[] if stop else goals,
    )
    return dict(
        id=number,
        family=family,
        kind="control" if stop else "positive",
        fault=fault,
        analysis=dict(curves=curves, viewport=[origin + unit * start, origin + unit * end], plan=plan),
        recovery=recovery,
        grant=grant,
        oracle=expected,
    )


def generate(suite):
    cases = []
    for f, k, layout in FAMILIES[suite]:
        for v in range(4):
            cases.append(make(suite, f, k, layout, v, len(cases) + 1))
    for i, reason in enumerate(
        ("threshold", "scope", "alignment", "lock", "budget", "invalid", "flat", "permanent")
    ):
        k, layout = (
            ("AC", "double_right")
            if reason == "alignment"
            else ("AB", ["left", "right", "irregular"][list(FAMILIES).index(suite)])
        )
        cases.append(make(suite, suite + "_" + reason, k, layout, i % 4, len(cases) + 1, stop=reason))
    return cases


def freeze(suite):
    rows = generate(suite)
    return (
        "[\n  "
        + ",\n  ".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in rows)
        + "\n]\n"
    ).encode()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    out = parser.parse_args().out
    out.mkdir(parents=True, exist_ok=False)
    for suite in FAMILIES:
        body = freeze(suite)
        (out / ("authorized_" + suite + ".json")).write_bytes(body)
        print(suite, hashlib.sha256(body).hexdigest(), len(body))
