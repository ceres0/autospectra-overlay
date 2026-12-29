"""Read-only numerical checks for preapproved local revisions.

Control comparisons always keep the scope, offsets and minimum distance fixed.
No reference labels, free text or model output are needed to validate a cutoff.
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING

import numpy as np

from .authorization import full_movements
from .numeric import Signal, max_shift, quality
from .schemas import CheckFinding, MeasurementCheck, Peak, Plan, Proposal, Row, Snapshot

if TYPE_CHECKING:
    from .flow import Context, State


def signal(ctx: Context, i: int) -> Signal:
    if i not in ctx.signals:
        ctx.signals[i] = Signal.load(ctx.data.curves[i])
    return ctx.signals[i]


def active_check(state: State) -> MeasurementCheck | None:
    records = state.get("verification", [])
    if not records or records[-1]["cycle"] != state["replans"] or records[-1]["kind"] != "threshold":
        return None
    return MeasurementCheck.model_validate(records[-1])


def checked_proposal(state: State, request: Proposal | None) -> Proposal | None:
    if request is None or request.kind != "lower_threshold":
        return request
    record = active_check(state)
    if not record:
        return request
    if record.outcome in {"blocked", "deferred"} or record.chosenPct is None:
        return None
    if request.plan.minProminencePct != record.proposedPct:
        return None
    if record.outcome == "passed":
        return request
    return request.model_copy(
        update={
            "plan": request.plan.model_copy(update={"minProminencePct": record.chosenPct}),
            "reason": record.reason,
        }
    )


def signature(peaks: list[Peak]):
    return [(p.left, p.apex, p.right) for p in peaks]


def independent_area(s: Signal, p: Peak):
    """Sum the individual interior sample weights. Baseline endpoints contribute zero."""
    a, b = p.left, p.right
    if not 0 <= a < p.apex < b < len(s.x):
        raise ValueError("Peak outside measurement")
    x, y = s.x[a : b + 1], s.y[a : b + 1]
    with np.errstate(over="raise", invalid="raise", divide="raise"):
        z = (y - y[0]) - (y[-1] - y[0]) * ((x - x[0]) / (x[-1] - x[0]))
        return math.fsum(np.maximum(z[1:-1], 0) * ((x[2:] - x[:-2]) * 0.5))


def compare(
    i: int, prior: list[Peak], after: list[Peak], *, span: float, samples: Signal | None
) -> CheckFinding | None:
    if prior and signature(prior) == signature(after):
        return None
    if not prior and len(after) == 1:
        return None
    previous = {p.apex for p in prior}
    extras = [p for p in after if p.apex not in previous]
    extra = max((p.prominence / span * 100 for p in extras), default=None) if span > 0 else None
    code = "extra" if prior and extras else "changed" if prior else "ambiguous" if after else "missing"
    return CheckFinding(
        index=i,
        code=code,
        originalCount=len(prior),
        candidateCount=len(after),
        extraProminencePct=extra,
        originalArea=math.fsum(independent_area(samples, p) for p in prior) if samples else None,
        candidateArea=math.fsum(independent_area(samples, p) for p in after) if samples else None,
    )


def inspect_cutoff(state: State, ctx: Context, proposal: Proposal, future: list[str]) -> MeasurementCheck:
    """Try the usual proposal, then at most one derived common cutoff."""
    rows = [Row.model_validate(r) for r in state["current"]["rows"]]
    current = proposal.plan.minProminencePct
    caps = [
        f["value"] for f in state["findings"] if f["code"] == "weak_peaks" and f.get("value") is not None
    ]
    ceiling = min(caps)
    bounds = ctx.data.viewport if proposal.plan.scope == "viewport" else None
    count = 0
    quantify = proposal.plan.skill in {"integrate", "report"}

    def inspect(plan):
        nonlocal count
        conflicts = []
        for i, row in enumerate(rows):
            ctx.check()
            if row.error:
                conflicts.append(
                    CheckFinding(index=i, code="unavailable", originalCount=0, candidateCount=0)
                )
                continue
            s = signal(ctx, i)
            start, end = s.bounds(bounds, row.xOffset)
            after, _, _ = s.detect(plan, start, end)
            count += 1
            issue = compare(
                i, row.peaks, after, span=float(np.ptp(s.y[start:end])), samples=s if quantify else None
            )
            if issue:
                conflicts.append(issue)
        return conflicts

    def outcome(status, text, findings, chosen=None):
        return MeasurementCheck(
            cycle=state["replans"],
            kind="threshold",
            outcome=status,
            reason=text,
            proposedPct=current,
            ceilingPct=ceiling,
            chosenPct=chosen,
            protectedRows=sum(bool(r.peaks) for r in rows),
            findings=findings,
            checks=count,
        )

    def anticipate(value):
        """Check independent already-admissible scope and shift changes.

        No mutation of input or approval: if the proposal would not be stable,
        remeasure the upstream condition first, then plan from fresh facts.
        """
        nonlocal count
        if not future or state["replans"] + 1 >= min(ctx.recovery.maxChanges, ctx.limits.max_replans):
            return None
        for action in ("expand_scope", "use_correlation"):
            if action not in future:
                continue
            expanded = action == "expand_scope"
            shifts = full_movements(state, ctx) if expanded and proposal.plan.align else {}
            revised = proposal.plan.model_copy(
                update={"scope": "full" if expanded else proposal.plan.scope, "minProminencePct": value}
            )
            old = revised.model_copy(update={"minProminencePct": ctx.data.plan.minProminencePct})
            conflicts = []
            for i, row in enumerate(rows):
                ctx.check()
                if not expanded and str(i) not in state["suggested"]:
                    continue
                s = signal(ctx, i)
                offset = (row.xOffset + shifts.get(str(i), 0)) if expanded else state["suggested"][str(i)]
                start, end = s.bounds(None if expanded else bounds, offset)
                if end - start < 3:
                    conflicts.append(
                        CheckFinding(
                            index=i, code="unavailable", originalCount=len(row.peaks), candidateCount=0
                        )
                    )
                    continue
                before, _, _ = s.detect(old, start, end)
                after, _, _ = s.detect(revised, start, end)
                count += 2
                hit = compare(
                    i, before, after, span=float(np.ptp(s.y[start:end])), samples=s if quantify else None
                )
                if hit:
                    conflicts.append(hit)
            if conflicts:
                change = "扩大范围" if expanded else "调整位移"
                return outcome(
                    "deferred",
                    change + "后相对突出度或峰表会变化，暂缓降阈值，先根据新的测量范围或位移复算。",
                    conflicts,
                )
        return None

    conflicts = inspect(proposal.plan)
    if not conflicts:
        return anticipate(current) or outcome(
            "passed", "原建议能恢复未检出项，已有峰的峰顶和边界保持不变。", [], current
        )
    if any(f.code == "ambiguous" for f in conflicts):
        return outcome(
            "blocked", "未检出曲线在候选阈值下出现多个峰，无法自动确认目标，请分开复核。", conflicts
        )
    if any(f.code != "extra" or f.extraProminencePct is None for f in conflicts):
        return outcome("blocked", "候选阈值不能同时保护已有峰和恢复未检出项，保留当前测量。", conflicts)
    # An inclusive threshold must be *strictly* above every newly admitted
    # prominence. The weakest recoverable curve sets the other endpoint.
    lower = max(f.extraProminencePct for f in conflicts)
    candidate = max(current, lower + (ceiling - lower) / 2)
    if (
        lower >= ceiling
        or candidate <= lower
        or candidate > ceiling
        or candidate >= state["plan"]["minProminencePct"]
    ):
        return outcome("blocked", "不存在能兼顾已有峰与弱峰的公共阈值，请按曲线分开复核。", conflicts)
    actual = inspect(proposal.plan.model_copy(update={"minProminencePct": candidate}))
    if actual:
        return outcome("blocked", "替代阈值复算仍有冲突，未改变突出度。", actual)
    return anticipate(candidate) or outcome(
        "adjusted", "原建议会改变已有峰表，已找到并复验一个更保守的公共阈值。", conflicts, candidate
    )


def close(a, b):
    return a is not None and b is not None and math.isclose(a, b, rel_tol=1e-8, abs_tol=1e-8)


def check_integrals(s: Signal, row: Row, plan: Plan) -> bool:
    """Integrate independently from original samples and the reported valleys.

    Use a weighted sum, not the production integrator's vector of adjacent trapezoids.
    """
    if plan.skill not in ("report", "integrate"):
        return row.totalArea is None and all(p.area is None and p.areaPct is None for p in row.peaks)
    areas = []
    for p in row.peaks:
        area = independent_area(s, p)
        if not close(area, p.area):
            return False
        areas.append(area)
    total = math.fsum(areas)
    return close(total, row.totalArea) and all(
        close(value / total * 100 if total else 0, p.areaPct)
        for p, value in zip(row.peaks, areas, strict=True)
    )


def matches_position(state: State, ctx: Context, latest: Snapshot, i: int) -> bool:
    """Validate the actual raw coordinate transform, including implicit movements."""
    row = latest.measurement.rows[i]
    curve = ctx.data.curves[i]
    if not latest.plan.align or curve.locked or i == len(ctx.data.curves) - 1:
        return row.xOffset == curve.xOffset
    origin = ctx.data.curves[-1].xOffset
    bounds = ctx.data.viewport if latest.plan.scope == "viewport" else None
    ref = signal(ctx, len(ctx.data.curves) - 1).cut(bounds, origin)
    raw = signal(ctx, i).cut(bounds, origin)
    if str(i) in state.get("offsets", {}):
        return (
            latest.strategy == "correlation"
            and row.xOffset == state["offsets"][str(i)]
            and quality(ref, raw, row.xOffset - origin) >= 0.8
        )
    expected = max_shift(ref, raw)
    return (
        expected is not None
        and close(row.xOffset, origin + expected)
        and quality(ref, raw, expected) >= 0.75
    )


def final_check(state: State, ctx: Context, latest: Snapshot) -> MeasurementCheck:
    plan = latest.plan
    rows = latest.measurement.rows
    bounds = ctx.data.viewport if plan.scope == "viewport" else None
    original = ctx.data.plan
    recorded = state.get("automatic", [])
    confirmed = recorded[-1]["after"] if recorded else original.model_dump()
    if len(rows) != len(ctx.data.curves) or plan.model_dump() != confirmed:
        return MeasurementCheck(
            cycle=state["replans"],
            kind="final",
            outcome="blocked",
            reason="曲线数量或测量参数与已授权记录不一致，不能载入。",
        )
    lower = plan.minProminencePct < original.minProminencePct
    control = plan.model_copy(update={"minProminencePct": original.minProminencePct})
    results = []
    checked = 0
    protected = 0
    for i, row in enumerate(rows):
        ctx.check()
        s = signal(ctx, i)
        start, end = s.bounds(bounds, row.xOffset)
        predicted, _, clipped = s.detect(plan, start, end)
        checked += 1

        def issue(code, row=row, i=i, predicted=predicted):
            return CheckFinding(
                index=i, code=code, originalCount=len(predicted), candidateCount=len(row.peaks)
            )

        if (
            row.index != i
            or row.error
            or clipped
            or not predicted
            or row.pointCount != end - start
            or signature(predicted) != signature(row.peaks)
            or not all(
                close(p.height, q.height) and close(p.prominence, q.prominence)
                for p, q in zip(predicted, row.peaks, strict=True)
            )
        ):
            results.append(issue("changed"))
            continue
        if not check_integrals(s, row, plan):
            results.append(issue("integral"))
            continue
        if plan.align and not ctx.data.curves[i].locked and i != len(rows) - 1:
            checked += 1
        if not matches_position(state, ctx, latest, i):
            results.append(issue("alignment"))
            continue
        if state["replans"]:
            base = state["snapshots"][0]["measurement"]["rows"][i]["xOffset"]
            previous = state["snapshots"][-2]["measurement"]["rows"][i]["xOffset"]
            maximum = ctx.grant.maxShiftDelta or 0
            if abs(base - row.xOffset) > maximum or abs(previous - row.xOffset) > maximum:
                results.append(issue("limits"))
                continue
        if lower:
            before, _, _ = s.detect(control, start, end)
            checked += 1
            protected += int(bool(before))
            problem = compare(
                i,
                before,
                row.peaks,
                span=float(np.ptp(s.y[start:end])),
                samples=s if plan.skill in {"report", "integrate"} else None,
            )
            if problem:
                results.append(problem)
    summary = latest.measurement.summary
    if plan.skill == "report" and (
        not summary
        or summary.peakCount != sum(len(r.peaks) for r in rows)
        or summary.failures != 0
        or summary.empty != sum(not r.peaks for r in rows)
    ):
        if not results:
            results.append(
                CheckFinding(index=0, code="integral", originalCount=0, candidateCount=len(rows[0].peaks))
            )
    return MeasurementCheck(
        cycle=state["replans"],
        kind="final",
        outcome="blocked" if results else "passed",
        reason=(
            "最终测量未通过独立核验，已停止载入。请核对受影响的曲线。"
            if results
            else "已从原始采样复算峰表与数值，最终测量通过本机核验。"
        ),
        chosenPct=plan.minProminencePct,
        protectedRows=protected,
        checks=checked,
        findings=results,
    )
