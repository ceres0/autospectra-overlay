"""Numerical primitives on the original X grid. Ordinal indices match the browser worker."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.signal import find_peaks

from .schemas import Curve, Peak, Plan

EPS = 4 * np.finfo(np.float64).eps


@dataclass(frozen=True)
class Signal:
    x: np.ndarray
    y: np.ndarray

    @classmethod
    def load(cls, c: Curve) -> Signal:
        values = np.asarray(c.data, dtype=np.float64)
        if not len(values) or not np.all(np.isfinite(values)) or np.any(values[1:, 0] <= values[:-1, 0]):
            raise ValueError("采样点缺失或时间轴未严格递增")
        return cls(values[:, 0], values[:, 1])

    def bounds(self, viewport: list[float] | None, shift: float) -> tuple[int, int]:
        if viewport is None:
            return 0, len(self.x)
        a, b = viewport
        lo, hi = a - shift, b - shift
        if shift:
            lo -= EPS * max(abs(a), abs(shift))
            hi += EPS * max(abs(b), abs(shift))
        if not np.isfinite([lo, hi]).all() or hi <= lo:
            raise ValueError("视口范围无效")
        return int(self.x.searchsorted(lo)), int(self.x.searchsorted(hi, side="right"))

    def cut(self, viewport: list[float] | None, shift: float):
        lo, end = self.bounds(viewport, shift)
        return Signal(self.x[lo:end], self.y[lo:end])

    def heights(self, left: int, right: int):
        x = self.x[left : right + 1]
        y = self.y[left : right + 1]
        with np.errstate(over="raise", invalid="raise", divide="raise"):
            return np.maximum(0, (y - y[0]) - (y[-1] - y[0]) * ((x - x[0]) / (x[-1] - x[0])))

    def detect(self, plan: Plan, lo: int, end: int) -> tuple[list[Peak], float, bool]:
        if end - lo < 3:
            raise ValueError("分析范围内至少需要 3 个采样点")
        y = self.y[lo:end]
        with np.errstate(over="raise"):
            span = float(np.ptp(y))
            if not np.isfinite(self.x[end - 1] - self.x[lo]):
                raise ValueError("采样数值跨度过大")
        if not span:
            return [], 0, False
        local, info = find_peaks(y, prominence=(None, None))
        raw = info["prominences"]
        highest = float(raw.max(initial=0)) / span * 100
        threshold = span * (plan.minProminencePct / 100)
        candidates = [
            (int(i) + lo, float(v))
            for i, v in zip(local, raw, strict=True)
            if v >= threshold or threshold - v <= EPS * threshold
        ]
        if plan.minDistance > 0:
            hidden = set()
            for i in sorted(range(len(candidates)), key=lambda k: -candidates[k][1]):
                if i in hidden:
                    continue
                position = self.x[candidates[i][0]]
                for direction in (-1, 1):
                    j = i + direction
                    while 0 <= j < len(candidates):
                        d = abs(self.x[candidates[j][0]] - position)
                        if d >= plan.minDistance or plan.minDistance - d <= EPS * plan.minDistance:
                            break
                        hidden.add(j)
                        j += direction
            candidates = [c for i, c in enumerate(candidates) if i not in hidden]
        peaks = []
        clipped = False
        for k, (apex, prominence) in enumerate(candidates):
            before = candidates[k - 1][0] if k else lo
            after = candidates[k + 1][0] if k + 1 < len(candidates) else end - 1
            left = apex - int(np.argmin(self.y[before : apex + 1][::-1]))
            right = apex + int(np.argmin(self.y[apex : after + 1]))
            if (left == lo and lo > 0 and self.y[lo - 1] < self.y[lo]) or (
                right == end - 1 and end < len(self.x) and self.y[end] < self.y[end - 1]
            ):
                clipped = True
            height = float(self.heights(left, right)[apex - left])
            peaks.append(Peak(left=left, apex=apex, right=right, prominence=prominence, height=height))
        return peaks, highest, clipped

    def integrate(self, peaks: list[Peak]) -> float:
        previous = 0
        total = 0.0
        for peak in peaks:
            a, b = peak.left, peak.right
            if not previous <= a < peak.apex < b < len(self.x):
                raise ValueError("峰边界无效")
            previous = b
            h = self.heights(a, b)
            with np.errstate(over="raise", invalid="raise"):
                area = float(np.sum((h[1:] / 2 + h[:-1] / 2) * np.diff(self.x[a : b + 1])))
            total += area
            if not np.isfinite(total):
                raise ValueError("积分面积超出数值范围")
            peak.area = area
        for peak in peaks:
            peak.areaPct = peak.area / total * 100 if total else 0.0
        return total


def max_shift(ref: Signal, target: Signal) -> float | None:
    if any(len(s.x) < 2 or s.y.max() == s.y.min() for s in (ref, target)):
        return None
    shift = float(ref.x[np.argmax(ref.y)] - target.x[np.argmax(target.y)])
    return shift if np.isfinite(shift) else None


def quality(ref: Signal, target: Signal, shift: float) -> float:
    """Pearson correlation penalized by missing overlap, not a calibrated probability."""
    if not len(ref.x) or not len(target.x):
        return 0.0
    grid = ref.x - shift
    keep = (grid >= target.x[0]) & (grid <= target.x[-1])
    if np.count_nonzero(keep) < 3:
        return 0.0
    a = ref.y[keep]
    b = np.interp(grid[keep], target.x, target.y)
    with np.errstate(all="ignore"):
        a = a - a.mean()
        b = b - b.mean()
        denom = float(np.linalg.norm(a) * np.linalg.norm(b))
        score = float(np.dot(a, b)) / denom if denom else 0.0
    return max(0.0, min(1.0, score)) * float(keep.mean()) if np.isfinite(score) else 0.0


def correlate(ref: Signal, target: Signal, check) -> tuple[float, float] | None:
    """Bounded cross-correlation search using the coarser time interval."""
    if min(len(ref.x), len(target.x)) < 3:
        return None
    step = max(float((s.x[-1] - s.x[0]) / (len(s.x) - 1)) for s in (ref, target))
    if not np.isfinite(step) or step <= 0:
        return None

    # Cap the diagnostic search cost without resampling any area calculations.
    def sample(s):
        if len(s.x) <= 4096:
            return s
        ids = np.linspace(0, len(s.x) - 1, 4096, dtype=int)
        return Signal(s.x[ids], s.y[ids])

    a, b = sample(ref), sample(target)
    best = None
    for lag in range(-120, 121):
        if lag % 16 == 0:
            check()
        shift = float(ref.x[0] - target.x[0] - lag * step)
        if not np.isfinite(shift):
            continue
        score = quality(a, b, shift)
        if score > 0 and (
            best is None
            or score > best[1] + 1e-12
            or (abs(score - best[1]) <= 1e-12 and abs(shift) < abs(best[0]))
        ):
            best = (shift, score)
    return best
