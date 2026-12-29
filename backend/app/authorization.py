"""Purely local effect checks for an explicitly bounded, single task grant."""

from __future__ import annotations

import math
import re
from typing import TYPE_CHECKING

from .numeric import Signal, max_shift
from .preferences import A, B, C, H, RouteRecord, concepts, priority
from .schemas import AppliedRevision, Plan, Proposal

if TYPE_CHECKING:
    from .flow import Context, State

# Never turn an instruction to stop, preserve or avoid a change into permission.
VETO = re.compile("人工|复核|保留(?!时间)|保持|维持|原样|现状|不|别|只顾|只要|只有|仅")
FATAL = {"invalid_curve", "invalid_reference", "insufficient_samples", "numeric_error"}


def restriction(state: State, ctx: Context) -> str | None:
    p = ctx.recovery
    if not ctx.grant or not p or ctx.cadence != "hybrid":
        return "没有本任务的自动修订授权。"
    if VETO.search(p.compact()):
        return "偏好中有保留、复核或限制性要求，需要人工判断。"
    if any(x["code"] in FATAL for x in state["findings"]):
        return "存在无法自动修复的曲线，保留结果供复核。"
    if state["replans"] >= min(ctx.limits.max_replans, p.maxChanges):
        return "已达到授权修订次数，仍有质量问题。"
    return None


def movements(state: State, ctx: Context, proposal: Proposal) -> dict[str, float]:
    """Expanding a viewport can also change maximum alignment. Forecast that effect."""
    rows = state["current"]["rows"]
    if proposal.kind == C:
        return {key: value - rows[int(key)]["xOffset"] for key, value in proposal.candidateOffsets.items()}
    if proposal.kind != A or not proposal.plan.align:
        return {}

    def signal(i):
        if i not in ctx.signals:
            ctx.signals[i] = Signal.load(ctx.data.curves[i])
        return ctx.signals[i]

    ref = len(rows) - 1
    result = {}
    for i, curve in enumerate(ctx.data.curves[:-1]):
        if curve.locked or str(i) in state["offsets"]:
            continue
        shift = max_shift(signal(ref), signal(i))
        actual = curve.xOffset if shift is None else ctx.data.curves[ref].xOffset + shift
        if actual != rows[i]["xOffset"]:
            result[str(i)] = actual - rows[i]["xOffset"]
    return result


def permitted(state: State, ctx: Context, proposal: Proposal) -> bool:
    p = ctx.recovery
    g = ctx.grant
    if not p or not g or restriction(state, ctx) or p.locked(proposal.kind):
        return False
    if proposal.kind in state.get("changed", []):
        return False
    before = Plan.model_validate(state["plan"])
    wanted = before.model_copy()
    if proposal.kind == A:
        if before.scope != "viewport" or not g.expandToFull:
            return False
        wanted.scope = "full"
    elif proposal.kind == B:
        n = proposal.plan.minProminencePct
        if g.minProminencePct is None or not 0 < n < before.minProminencePct or n < g.minProminencePct:
            return False
        wanted.minProminencePct = n
    elif proposal.kind == C:
        if not before.align or state["strategy"] != "maximum" or not proposal.candidateOffsets:
            return False
        if proposal.candidateOffsets != state["suggested"]:
            return False
    if proposal.plan != wanted or proposal.strategy != (
        "correlation" if proposal.kind == C else state["strategy"]
    ):
        return False
    if proposal.kind != C and proposal.candidateOffsets:
        return False
    try:
        shifts = movements(state, ctx, proposal)
    except (ValueError, OverflowError, FloatingPointError):
        return False
    for key, delta in shifts.items():
        i = int(key)
        if not 0 <= i < len(ctx.data.curves) - 1 or ctx.data.curves[i].locked or p.lockAlignment:
            return False
        if not math.isfinite(delta) or g.maxShiftDelta is None or abs(delta) > g.maxShiftDelta:
            return False
        if state["snapshots"]:
            original = state["snapshots"][0]["measurement"]["rows"][i]["xOffset"]
            current = state["current"]["rows"][i]["xOffset"]
            if abs((current - original) + delta) > g.maxShiftDelta:
                return False
    return True


def bounded_proposal(state: State, ctx: Context, proposal: Proposal | None) -> Proposal | None:
    """Never relax the floor. Preserve a less invasive feasible correction."""
    if not ctx.grant or not proposal or proposal.kind != B or ctx.revision_policy == "initial":
        return proposal
    floor = ctx.grant.minProminencePct
    if floor is None or proposal.plan.minProminencePct >= floor:
        return proposal
    weakest = min(
        (
            entry["value"]
            for entry in state["findings"]
            if entry["code"] == "weak_peaks" and entry.get("value") is not None
        ),
        default=0,
    )
    if floor > weakest or floor >= state["plan"]["minProminencePct"]:
        return None
    plan = proposal.plan.model_copy(update={"minProminencePct": floor})
    return proposal.model_copy(
        update={"plan": plan, "reason": "常规建议低于授权下限。下限仍能覆盖最弱候选，按下限重测全部曲线。"}
    )


def affects_threshold(state: State, ctx: Context, threshold: float) -> bool:
    """A fixed absolute prominence can fall below the percentage after expanding.

    Compare dynamic ranges only. Never look at an oracle, extra model data, or
    a counterfactual peak table. Recalculate the proposal after any scope change.
    """
    for finding in state["findings"]:
        if finding["code"] != "weak_peaks" or finding.get("value") is None:
            continue
        i = finding["index"]
        if i not in ctx.signals:
            ctx.signals[i] = Signal.load(ctx.data.curves[i])
        s = ctx.signals[i]
        window = s.cut(ctx.data.viewport, state["current"]["rows"][i]["xOffset"])

        def span(signal):
            return float(signal.y.max()) - float(signal.y.min())

        if threshold * span(s) > finding["value"] * span(window):
            return True
    return False


def comparison(text: str) -> str | None:
    """Resolve one explicit comparison only; nested conditions stay unresolved."""
    if re.search("如果|若|假如|除非|否则|只在|才可|条件|当|同时|是否|有问题|存在|没有", text):
        return None
    pair = concepts(text)
    if len(pair) != 2 or H in pair:
        return None
    if m := re.fullmatch("(.+?)优先于(.+)", text):
        if concepts(m[1]) == [pair[0]] and concepts(m[2]) == [pair[1]]:
            return pair[0]
    if m := re.fullmatch("(.+?)(?:或者|或|和|与)(.+?)，(?:更在意|更看重|优先)(前者|后者)", text):
        if concepts(m[1]) == [pair[0]] and concepts(m[2]) == [pair[1]]:
            return pair[int(m[3] == "后者")]
    clauses = text.split("，")
    if len(clauses) != 2 or any(len(concepts(c)) != 1 for c in clauses):
        return None
    marked = [c for c in clauses if re.match("^(?:也|但)?更(?:在意|看重|重视|关心)", c)]
    if len(marked) == 1:
        return concepts(marked[0])[0]
    return None


def select(state: State, ctx: Context, options, strategy, threshold=None) -> RouteRecord:
    def route(source, action, reason):
        return RouteRecord(
            source=source, available=options, cycle=state["replans"], selected=action, reason=reason
        )

    if not options:
        return route(
            "guard", H, restriction(state, ctx) or "没有可在预授权数值界限和观测条件内执行的修订。"
        )
    if strategy == "fixed" or not ctx.recovery.brief:
        return route("fixed", options[0], "按本机固定顺序处理预授权范围内的异常。")
    if len(options) == 1:
        return route("rules", options[0], "仅有一项修订符合当前观测和预授权。")
    if (
        ctx.revision_policy != "initial"
        and A in options
        and B in options
        and threshold is not None
        and affects_threshold(state, ctx, threshold)
    ):
        return route("rules", A, "放宽范围可能改变候选峰相对突出度，先确定范围并重新估算阈值。")
    rank = priority(
        ctx.recovery.compact(), {f["code"] for f in state["findings"]}, bool(state["suggested"])
    )
    if rank.confident:
        choice = next((x for x in rank.order if x in options or x == H), options[0])
        return route(
            "rules",
            choice,
            rank.reason if choice in rank.order else "优先项已处理，继续修订其余可恢复异常。",
        )
    if ctx.revision_policy == "selective" and (preferred := comparison(ctx.recovery.compact())) in options:
        return route("rules", preferred, "两个可行目标有明确比较关系，按用户强调的目标优先。")
    if ctx.revision_policy != "initial" and state.get("changed") and state.get("routing"):
        old = state["routing"][-1]
        if set(options).issubset(old["available"]):
            return route("fixed", options[0], "已处理首次取舍，剩余可行项没有新增分歧，按本机顺序继续。")
    if strategy == "hybrid":
        return route("model", None, rank.reason)
    return route("fixed", options[0], "偏好顺序不明确，依照本次解决全部异常的授权采用固定顺序。")


def audit(state: State, ctx: Context, proposal: Proposal) -> dict:
    return AppliedRevision(
        cycle=state["replans"] + 1,
        kind=proposal.kind,
        source=state["routing"][-1]["source"],
        before=state["plan"],
        after=proposal.plan,
        strategy=proposal.strategy,
        affected=proposal.affected if proposal.kind == C else list(range(len(ctx.data.curves))),
        offsetDeltas=movements(state, ctx, proposal),
        reason=proposal.reason,
    ).model_dump()
