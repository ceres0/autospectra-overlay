"""Closed registry of typed signal operations. No model or user-supplied callable."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

from .numeric import Signal, correlate, max_shift, quality
from .schemas import AnalysisInput, Finding, Measurement, Observation, Plan, Row, Tool, ToolRun, Totals

Outcome = Literal["succeeded", "skipped", "failed"]


class TransientToolError(Exception):
    """Only explicitly typed transient failures can consume the retry budget."""


class PermanentToolError(Exception):
    pass


class RunStopped(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass
class Batch:
    input: AnalysisInput
    plan: Plan
    result: Measurement
    findings: list[Finding]
    offsets: dict[str, float]
    check: Callable[[], None]
    signals: dict[int, Signal] = field(default_factory=dict)

    @property
    def viewport(self):
        return self.input.viewport if self.plan.scope == "viewport" else None

    def get(self, index: int) -> Signal:
        if index not in self.signals:
            self.signals[index] = Signal.load(self.input.curves[index])
        return self.signals[index]

    def mark(self, index, code, value=None):
        self.findings.append(Finding(index=index, code=code, value=value))

    def run(self, name: Tool) -> Observation:
        start = len(self.findings)
        rows = self.result.rows
        record = ToolRun(tool=name, succeeded=0, skipped=0, failed=0)
        if name == "summarize":
            valid = [row for row in rows if row.error is None]
            self.result.summary = Totals(
                peakCount=sum(len(row.peaks) for row in valid),
                failures=len(rows) - len(valid),
                empty=sum(not row.peaks for row in valid),
            )
            record.succeeded = len(valid)
            record.skipped = len(rows) - len(valid)
        else:
            for row in rows:
                self.check()
                if row.error:
                    record.skipped += 1
                    continue
                try:
                    outcome = REGISTRY[name](self, row)
                except (ValueError, FloatingPointError, OverflowError):
                    row.error = "采样点为空或时间轴非递增" if name == "read" else "数值范围或积分边界异常"
                    row.failedAt = name
                    row.peaks = []
                    row.totalArea = None
                    self.mark(row.index, "invalid_curve" if name == "read" else "numeric_error")
                    outcome = "failed"
                if outcome == "failed" and row.alignment == "aligned":
                    # Alignment is provisional until all requested measurements succeed.
                    row.alignment = "skipped"
                    row.xOffset = self.input.curves[row.index].xOffset
                    start_x, end_x = self.get(row.index).bounds(self.viewport, row.xOffset)
                    row.pointCount = end_x - start_x
                    for step in self.result.trace:
                        if step.tool in ("align", "align_correlation"):
                            step.succeeded -= 1
                            step.skipped += 1
                setattr(record, outcome, getattr(record, outcome) + 1)
            if name == "read" and self.plan.align and rows[-1].error:
                self.mark(rows[-1].index, "invalid_reference")
        self.result.trace.append(record)
        return Observation(
            tool=name,
            succeeded=record.succeeded,
            skipped=record.skipped,
            failed=record.failed,
            peaks=sum(len(r.peaks) for r in rows),
            findings=self.findings[start:],
        )


def read(b: Batch, row: Row) -> Outcome:
    c = b.input.curves[row.index]
    if b.plan.align:
        if row.index == len(b.input.curves) - 1:
            row.alignment = "reference"
        elif c.locked:
            row.alignment = "locked"
        else:
            row.alignment = "skipped"
    lo, end = b.get(row.index).bounds(b.viewport, c.xOffset)
    row.pointCount = end - lo
    return "succeeded"


def pair(b: Batch, row: Row):
    reference = b.result.rows[-1]
    if row.alignment in ("reference", "locked") or reference.error:
        return None
    ref = b.get(reference.index).cut(b.viewport, reference.xOffset)
    target = b.get(row.index).cut(b.viewport, reference.xOffset)
    return ref, target, reference.xOffset


def align(b: Batch, row: Row) -> Outcome:
    data = pair(b, row)
    if not data:
        return "skipped"
    ref, target, origin = data
    shift = max_shift(ref, target)
    if shift is None:
        b.mark(row.index, "low_alignment", 0.0)
        return "skipped"
    score = quality(ref, target, shift)
    if score < 0.75:
        b.mark(row.index, "low_alignment", score)
    row.xOffset = origin + shift
    row.alignment = "aligned"
    lo, end = b.get(row.index).bounds(b.viewport, row.xOffset)
    row.pointCount = end - lo
    return "succeeded"


def diagnose_shift(b: Batch, row: Row) -> Outcome:
    # This call may suggest a shift, but cannot change any observation.
    issue = next((f for f in b.findings if f.code == "low_alignment" and f.index == row.index), None)
    if not issue:
        return "skipped"
    data = pair(b, row)
    if not data:
        return "skipped"
    ref, target, origin = data
    alternative = correlate(ref, target, b.check)
    if (
        alternative
        and alternative[1] >= 0.8
        and alternative[1] > (issue.value or 0) + 0.08
        and abs(origin + alternative[0] - row.xOffset) > 1e-9
    ):
        b.offsets[str(row.index)] = origin + alternative[0]
        return "succeeded"
    b.mark(row.index, "ambiguous_shift")
    return "skipped"


def apply_correlation(b: Batch, row: Row) -> Outcome:
    # The approved candidate is immutable. Never silently change a second curve.
    if str(row.index) not in b.offsets:
        return align(b, row)
    if row.alignment in ("locked", "reference") or b.result.rows[-1].error:
        raise PermanentToolError()
    row.xOffset = b.offsets[str(row.index)]
    row.alignment = "aligned"
    lo, end = b.get(row.index).bounds(b.viewport, row.xOffset)
    row.pointCount = end - lo
    return "succeeded"


def detect(b: Batch, row: Row) -> Outcome:
    s = b.get(row.index)
    lo, end = s.bounds(b.viewport, row.xOffset)
    if end - lo < 3:
        row.failedAt = "detect"
        row.error = "分析范围内至少需要 3 个采样点"
        b.mark(row.index, "short_viewport" if b.viewport and len(s.x) >= 3 else "insufficient_samples")
        return "failed"
    peaks, best, clipped = s.detect(b.plan, lo, end)
    row.peaks = peaks
    if clipped:
        b.mark(row.index, "truncated")
    if not peaks:
        if 0 < best < b.plan.minProminencePct:
            b.mark(row.index, "weak_peaks", best)
        else:
            b.mark(row.index, "empty_signal")
    return "succeeded"


def integrate(b: Batch, row: Row) -> Outcome:
    row.totalArea = b.get(row.index).integrate(row.peaks)
    return "succeeded" if row.peaks else "skipped"


REGISTRY: dict[Tool, Callable[[Batch, Row], Outcome]] = {
    "read": read,
    "align": align,
    "align_correlation": apply_correlation,
    "diagnose_shift": diagnose_shift,
    "detect": detect,
    "integrate": integrate,
}


def fresh(data: AnalysisInput) -> Measurement:
    return Measurement(
        rows=[Row(index=i, pointCount=len(c.data), xOffset=c.xOffset) for i, c in enumerate(data.curves)],
        trace=[],
    )
