"""Supplementary study. Mirrors the independent polygon specifications on a second axis."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from .make_authorized import A, B, C, analytical

STUDIES = ("interaction", "mirror")
TOPICS = {
    "interaction": {A: "补全峰尾", B: "找回弱峰", C: "改善位置偏差"},
    "mirror": {A: "补足积分覆盖", B: "减少小峰漏检", C: "用互相关对齐"},
}


def wording(suite, k, v):
    goal = TOPICS[suite][k]
    return {
        "interaction": [
            f"若有候选峰，先{goal}再顾其他",
            f"尽量先{goal}，最后处理其余问题",
            f"只在有可靠的替代位移时才优先{goal}",
            f"如果还有偏差就先{goal}",
            f"假如边界被切掉，先{goal}，然后处理其余",
            f"即使有弱信号，也尽量先{goal}",
        ],
        "mirror": [
            f"位置和弱峰都要顾及，尽量先{goal}",
            f"假如有弱峰，主要精力先放在{goal}上",
            f"只在峰尾被切掉时才先{goal}",
            f"若还有位置问题，先{goal}再考虑其他",
            f"如果有可靠的替代位移则先{goal}",
            f"要是有候选峰，就尽量先{goal}",
        ],
    }[suite][v]


def case(suite, family, v, index, stop=None):
    mirror = suite == "mirror"
    size = 29 if mirror else 25
    unit = ([0.5, 1, 0.25, 2, 1, 0.5] if mirror else [1, 0.25, 0.5, 1, 2, 0.25])[v]
    origin = 100 + index * 3
    lo, hi = (size - 1 - 22.5, size - 1 - 6) if mirror else (6, 22.5)
    needed = {"coupled": [B, C], "anchor": [A, B], "interference": [A, C]}[family]
    keep_window = family == "coupled"
    rows = []
    curves = []

    def add(y, supports, *, delay=0, locked=True):
        pos = len(rows)
        amplitude = index + pos * 2 + 3
        bias = index * 2 + pos
        if mirror:
            y = list(reversed(y))
            supports = [tuple(size - 1 - j for j in reversed(bounds)) for bounds in reversed(supports)]
            delay = -delay
        xy = [[origin + unit * (j + delay), amplitude * h + bias] for j, h in enumerate(y)]
        curves.append(dict(data=xy, xOffset=0, locked=locked))
        row = analytical(xy, supports, -delay * unit)
        if keep_window:
            row["pointCount"] = sum(lo <= x <= hi for x in range(size))
        rows.append(row)

    def amplitude_curve(is_reference, delay):
        tall = 10 + v % 2
        a, b = (tall, tall - 1) if is_reference else (tall - 1, tall)
        y = [0] * size
        bounds = []
        if family == "anchor":
            y[0:5] = [0, 2, 15, 2, 0]
            bounds.append((0, 2, 4))
        y[7] = a
        y[13:18] = [0, 2, b, 2, 0]
        bounds.extend([(6, 7, 8), (13, 15, 17)])
        add(y, bounds, delay=delay, locked=False)

    y = [0] * size
    # In the coupled case the *moving* trace alone looks clipped. In the
    # other cases an immobile channel independently requires a wider view.
    if keep_window:
        y[19] = 12
        add(y, [(18, 19, 20)])
    else:
        y[4:9] = [0, 2, 4, 13, 0]
        add(y, [(4, 7, 8)])
    low = [0] * 11 + [9, 6] + [12] * (size - 13)
    if family == "interference":
        # The smaller local maximum is a constructed nuisance. At the initial
        # threshold it disappears from the final table once the anchor is visible.
        low[0:5] = [0, 3, 16, 3, 0]
        add(low, [(0, 2, 4)])
    else:
        add(low, [(10, 11, 12)])
    amplitude_curve(False, [0.25, 0.5, 0.25, 0.5, 0.5, 0.25][v])
    if mirror and v % 2:
        amplitude_curve(False, 0.25)
    amplitude_curve(True, 0)

    # Some pairs deliberately use the same instruction with different underlying
    # causes. This controls for a language-only shortcut.
    prefer = [C, A, B][v] if v < 3 else C if keep_window else A
    grant = dict(
        confirmed=True,
        resolveAll=True,
        expandToFull=True,
        minProminencePct=[2, 8, 6, 9, 3, 4][v],
        maxShiftDelta=unit * 8,
    )
    recovery = dict(
        maxChanges=3 if family == "interference" else 2,
        lockThreshold=False,
        lockScope=False,
        lockAlignment=False,
        brief=wording(suite, prefer, v) if not stop else "",
    )
    fault = None
    if stop == "budget":
        recovery["maxChanges"] = 1
    elif stop == "floor":
        grant["minProminencePct"] = 40
    elif stop == "scope":
        grant["expandToFull"] = False
    elif stop == "delta":
        grant["maxShiftDelta"] = 7.5 * unit
    elif stop == "lock":
        grant["minProminencePct"] = None
        recovery["lockThreshold"] = True
    elif stop == "permanent":
        fault = dict(kind="permanent", tool="detect", attempt=2)
    elif v == 4:
        fault = dict(kind="transient", tool="detect", attempt=2)
    return dict(
        id=index,
        family=suite + "_" + (stop or family),
        kind="control" if stop else "positive",
        fault=fault,
        analysis=dict(
            curves=curves,
            viewport=[origin + unit * lo, origin + unit * hi],
            plan=dict(
                skill="report", align=True, scope="viewport", minProminencePct=55, minDistance=v % 2 * unit
            ),
        ),
        recovery=recovery,
        grant=grant,
        oracle=dict(
            required=sorted(needed) if not stop else [],
            reason=stop,
            rows=rows if not stop else [],
            scope="viewport" if keep_window else "full",
            strategy="correlation" if C in needed else "maximum",
            first=prefer if not stop else None,
            status="failed" if stop == "permanent" else "review" if stop else "succeeded",
        ),
    )


def generate(suite):
    tasks = [
        case(suite, k, v, 6 * i + v + 1)
        for i, k in enumerate(("coupled", "anchor", "interference"))
        for v in range(6)
    ]
    for v, kind in enumerate(("budget", "floor", "scope", "delta", "lock", "permanent")):
        tasks.append(case(suite, "anchor" if kind == "scope" else "coupled", v, 19 + v, kind))
    return tasks


def freeze(suite):
    return (
        "[\n  "
        + ",\n  ".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in generate(suite))
        + "\n]\n"
    ).encode()


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, required=True)
    folder = p.parse_args().out
    folder.mkdir(parents=True, exist_ok=False)
    for suite in STUDIES:
        body = freeze(suite)
        (folder / ("authorized_" + suite + ".json")).write_bytes(body)
        print(suite, hashlib.sha256(body).hexdigest())
