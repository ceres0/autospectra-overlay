"""Result-conditioned planning. Graph state contains no raw samples or model credentials."""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal, TypedDict
from uuid import uuid4

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import interrupt

from . import authorization, verification
from .decisions import LABELS, Cadence, Choice, Judgement, Policy, Ticket, project
from .feedback_model import RESERVE
from .numeric import Signal
from .preferences import ORDER, PriorityFeedback, Recovery, RouteRecord, dispatch
from .schemas import (
    AnalysisInput,
    Difference,
    Finding,
    Measurement,
    MeasurementCheck,
    Observation,
    Plan,
    Proposal,
    Respond,
    RevisionGrant,
    Snapshot,
    Tool,
)
from .tools import Batch, PermanentToolError, RunStopped, TransientToolError, fresh

Version = Literal["v1", "v2", "v3"]


@dataclass(frozen=True)
class Limits:
    max_steps: int = 24
    max_retries: int = 1
    max_replans: int = 2
    seconds: float = 60
    max_decisions: int = 10
    max_tokens: int = 10_000


@dataclass
class Context:
    data: AnalysisInput
    version: Version = "v3"
    policy: Policy = "deterministic"
    cadence: Cadence = "branch"
    recovery: Recovery | None = None
    grant: RevisionGrant | None = None
    # Private experiment switches are not accepted by CreateTask.
    revision_policy: Literal[
        "initial", "bounded", "selective", "aware", "verify_only", "current_view", "verified"
    ] = "verified"
    comparison: Literal["fixed", "rules", "model", "hybrid"] | None = None
    decide: Callable[[Ticket], Choice] | None = None
    limits: Limits = field(default_factory=Limits)
    emit: Callable[[str, dict], None] = lambda key, event: None
    cancelled: Callable[[], bool] = lambda: False
    before: Callable[[Tool], None] = lambda name: None
    invoke: Callable[[Batch, Tool], Observation] = Batch.run
    clock: Callable[[], float] = time.perf_counter
    signals: dict[int, Signal] = field(default_factory=dict)
    started: float = field(init=False)
    carried: float = 0.0
    checked: float = 0.0

    def __post_init__(self):
        self.started = self.clock()

    def elapsed(self) -> float:
        return self.carried + self.clock() - self.started

    def check(self, force=False):
        now = self.clock()
        if self.elapsed() >= self.limits.seconds:
            raise RunStopped("timeout")
        if force or now - self.checked > 0.05:
            self.checked = now
            if self.cancelled():
                raise RunStopped("cancelled")


class State(TypedDict, total=False):
    plan: dict
    strategy: str
    current: dict
    findings: list[dict]
    offsets: dict[str, float]
    suggested: dict[str, float]
    snapshots: list[dict]
    reused: list[str]
    proposal: dict | None
    steps: int
    retries: int
    replans: int
    elapsed: float
    visited: list[str]
    tool: str
    last: dict | None
    fault: str
    route: str
    status: str
    message: str
    action: str
    duration: float
    turn: dict | None
    choices: list[dict]
    routing: list[dict]
    changed: list[str]
    automatic: list[dict]
    verification: list[dict]


def signature(plan: Plan, strategy: str) -> str:
    return plan.model_dump_json() + ":" + strategy


def initial(data: AnalysisInput) -> State:
    return State(
        plan=data.plan.model_dump(),
        strategy="maximum",
        current=fresh(data).model_dump(),
        snapshots=[],
        findings=[],
        offsets={},
        suggested={},
        steps=0,
        retries=0,
        replans=0,
        visited=[signature(data.plan, "maximum")],
        status="running",
        message="准备读取曲线",
        elapsed=0.0,
        proposal=None,
        fault="",
        last=None,
        choices=[],
        routing=[],
        changed=[],
        automatic=[],
        verification=[],
        turn=None,
    )


def finish(status, message):
    return {"status": status, "message": message, "route": "end", "proposal": None, "turn": None}


def stopped(reason):
    return (
        finish("cancelled", "任务已取消。")
        if reason == "cancelled"
        else finish("failed", "本机计算时间预算已耗尽。")
    )


def ordered(plan: Plan, strategy: str) -> list[Tool]:
    steps: list[Tool] = ["read"]
    if plan.align:
        steps.append("align" if strategy == "maximum" else "align_correlation")
    if plan.skill != "inspect":
        steps.append("detect")
    if plan.skill in ("integrate", "report"):
        steps.append("integrate")
    if plan.skill == "report":
        steps.append("summarize")
    return steps


def event(ctx: Context, state: State, kind: str, message: str, **extra):
    key = f"{state['replans']}:{state['steps']}:{kind}:{extra.get('tool', '')}"
    ctx.emit(key, dict(kind=kind, message=message, step=state["steps"], **extra))


def next_tool(state: State, ctx: Context) -> Tool | None:
    plan = Plan.model_validate(state["plan"])
    measurement = state["current"]
    rows = measurement["rows"]
    visited = {t["tool"] for t in measurement["trace"]}
    for name in ordered(plan, state["strategy"]):
        if name in visited:
            continue
        if ctx.version != "v1" and visited:
            if not any(not r.get("error") for r in rows):
                return None
            if name in ("align", "align_correlation") and (
                rows[-1].get("error")
                or not any(
                    not r.get("error") and not ctx.data.curves[i].locked for i, r in enumerate(rows[:-1])
                )
            ):
                continue
            if name == "integrate" and not any(r["peaks"] for r in rows if not r.get("error")):
                continue
        return name
    if (
        ctx.version == "v3"
        and state["strategy"] == "maximum"
        and "diagnose_shift" not in visited
        and any(f["code"] == "low_alignment" for f in state["findings"])
    ):
        return "diagnose_shift"
    return None


def planner(state: State, runtime: Runtime[Context]):
    ctx = runtime.context
    try:
        ctx.check(True)
    except RunStopped as stop:
        return stopped(stop.reason)
    name = next_tool(state, ctx)
    if not name:
        return {"route": "evaluate", "elapsed": ctx.elapsed()}
    if state["steps"] >= ctx.limits.max_steps:
        return finish("failed", "已达到工具调用上限。")
    event(ctx, state, "planned", "根据已完成步骤和有效曲线选择下一步。", tool=name)
    return {"tool": name, "route": "execute", "elapsed": ctx.elapsed()}


def executor(state: State, runtime: Runtime[Context]):
    ctx = runtime.context
    tool = state["tool"]
    result = Measurement.model_validate(state["current"])
    issues = [Finding.model_validate(f) for f in state["findings"]]
    suggested = dict(state["suggested"])
    batch = Batch(
        ctx.data,
        Plan.model_validate(state["plan"]),
        result,
        issues,
        suggested if tool == "diagnose_shift" else dict(state["offsets"]),
        ctx.check,
        ctx.signals,
    )
    start = ctx.clock()
    try:
        ctx.check(True)
        ctx.before(tool)
        event(ctx, state, "tool", "开始工具调用。", tool=tool)
        observation = ctx.invoke(batch, tool)
        ctx.check(True)
    except RunStopped as stop:
        return stopped(stop.reason)
    except (TransientToolError, PermanentToolError, TimeoutError, ConnectionError) as exc:
        return {
            "route": "observe",
            "fault": "permanent" if isinstance(exc, PermanentToolError) else "transient",
            "last": None,
            "steps": state["steps"] + 1,
            "elapsed": ctx.elapsed(),
            "duration": (ctx.clock() - start) * 1000,
        }
    return {
        "current": result.model_dump(),
        "findings": [f.model_dump() for f in issues],
        "suggested": suggested,
        "steps": state["steps"] + 1,
        "last": observation.model_dump(),
        "duration": (ctx.clock() - start) * 1000,
        "fault": "",
        "elapsed": ctx.elapsed(),
        "route": "observe",
    }


def observe(state: State, runtime: Runtime[Context]):
    ctx = runtime.context
    if state["fault"]:
        message = "工具暂时不可用。" if state["fault"] == "transient" else "工具报告不可重试的错误。"
        event(ctx, state, "observed", message, tool=state["tool"], durationMs=state["duration"])
    else:
        obs = Observation.model_validate(state["last"])
        event(
            ctx,
            state,
            "observed",
            f"成功 {obs.succeeded}，跳过 {obs.skipped}，失败 {obs.failed}。",
            tool=obs.tool,
            durationMs=state["duration"],
            observation=obs.model_dump(),
        )
    return {"elapsed": ctx.elapsed()}


def snapshot(state: State) -> dict:
    result = Measurement.model_validate(state["current"])
    plan = Plan.model_validate(state["plan"])
    if plan.skill in ("integrate", "report"):
        for r in result.rows:
            if not r.error and not r.peaks:
                r.totalArea = 0.0
    changes = []
    if state["snapshots"]:
        original = Snapshot.model_validate(state["snapshots"][0])
        for old, row in zip(original.measurement.rows, result.rows, strict=True):
            area = None if old.totalArea is None or row.totalArea is None else row.totalArea - old.totalArea
            changes.append(
                Difference(
                    index=row.index,
                    peakDelta=len(row.peaks) - len(old.peaks),
                    offsetDelta=row.xOffset - old.xOffset,
                    areaDelta=area,
                )
            )
    return Snapshot(
        plan=plan,
        strategy=state["strategy"],
        measurement=result,
        findings=state["findings"],
        differences=changes,
        reusedTools=state.get("reused", []),
    ).model_dump()


def needs_choice(state: State, ctx: Context) -> bool:
    # The first read and normal dependency chain do not require any prediction
    # in branch mode. Do not let a generated instruction bypass a hard step cap.
    if state["fault"]:
        return True
    next_name = next_tool(state, ctx)
    if next_name and state["steps"] >= ctx.limits.max_steps:
        return False
    if ctx.cadence == "step":
        return True
    if next_name == "diagnose_shift":
        return True
    if next_name is None:
        return bool(state["findings"])
    return bool(state["last"] and state["last"]["failed"])


def prepare_turn(state: State, ctx: Context):
    try:
        ctx.check(True)
    except RunStopped as e:
        return stopped(e.reason)
    update = {}
    if not state["fault"] and next_tool(state, ctx) is None:
        update["snapshots"] = [*state["snapshots"], snapshot(state)]
        event(ctx, state, "evaluated", "本轮测量已保存，等待选择下一步。")
    prior = state.get("choices", [])
    remaining = ctx.limits.max_tokens - sum(
        c["usage"]["input"] + c["usage"]["output"] for c in prior if c.get("usage")
    )
    if len(prior) >= ctx.limits.max_decisions or remaining < RESERVE:
        return {**update, **finish("review" if update else "failed", "模型决策预算已用完，未继续执行。")}
    feedback = project(state, ctx.data, ctx.limits.max_retries, ctx.limits.max_replans)
    if ctx.cadence == "hybrid" and ctx.recovery:
        feedback.preference = PriorityFeedback(
            settings=ctx.recovery, changed=state.get("changed", []), resolveAll=ctx.grant is not None
        )
    ticket = Ticket(
        id=uuid4().hex,
        feedback=feedback,
        preview=feedback.message(),
        remainingTokens=remaining,
        remainingMs=max(0, int((ctx.limits.seconds - ctx.elapsed()) * 1000)),
    )
    message = (
        "请核对本次分类反馈，授权云端选择下一步。" if ctx.policy == "cloud" else "本机模型正在选择下一步。"
    )
    event(ctx, state, "consult", message, tool=state["tool"])
    return {
        **update,
        "turn": ticket.model_dump(),
        "message": message,
        "route": "choose",
        "status": "waiting",
        "elapsed": ctx.elapsed(),
    }


def authorize_choice(state: State, ctx: Context, pick: Choice):
    """Validate effects independently of inference. Never repair a model action into a V3 answer."""
    action = pick.action
    next_name = None if state["fault"] else next_tool(state, ctx)
    complete = not state["fault"] and next_name is None
    review = (
        "review" if complete and any(not r.get("error") for r in state["current"]["rows"]) else "failed"
    )

    def reject(message):
        return False, finish(review, message)

    if pick.problem or not action:
        detail = {
            "invalid": "模型格式或动作无效。",
            "timeout": "决策超时。",
            "unmetered": "缺少模型用量。",
            "unavailable": "模型暂不可用。",
            "declined": "本次未授权发送。",
            "budget": "模型预算不足。",
        }.get(pick.problem, "没有有效决定。")
        return reject(detail + "已停止，未切换提供方。")
    if ctx.cadence == "hybrid" and action != "review" and action not in allowed_changes(state, ctx):
        return reject("该项不符合硬锁、已批准记录或当前观测，保留结果供复核。")
    if action == "stop" and (state["fault"] or all(r.get("error") for r in state["current"]["rows"])):
        return True, finish("failed", "模型选择停止，未宣布任务成功。")
    if action == "stop":
        return reject("仍有有效测量，不能标记为全部失败。")
    if action == "review" and complete and review == "review":
        return True, finish("review", "模型选择保留本轮测量，等待人工复核。")
    if action == "finish":
        if complete and not state["findings"] and review == "review":
            return True, finish("succeeded", "模型选择结束，本机已核验完成条件。")
        return reject("步骤不完整或存在质量问题，已阻止模型宣布成功。")
    if state["steps"] >= ctx.limits.max_steps:
        return reject("已达到工具调用上限。")
    if state["fault"]:
        if (
            action == "retry_tool"
            and state["fault"] == "transient"
            and state["retries"] < ctx.limits.max_retries
        ):
            return True, {"action": "retry", "route": "replan", "message": "重试临时故障。"}
        return reject("故障类型或预算不允许这项操作。")
    if action in {"expand_scope", "lower_threshold", "use_correlation"}:
        if complete and state["replans"] < ctx.limits.max_replans and proposal_for(state, ctx, action):
            return True, {
                "route": "replan",
                "action": action,
                "message": "本机已验证动作，提交预授权检查。"
                if ctx.grant
                else "本机验证通过，仍需用户确认。",
            }
        return reject("缺少对应的可行调整、完整测量或修订预算。")
    if action == next_name:
        # The model commits the tool ID. next_tool here is only a guard on
        # prerequisites. No graph result is sent back to the provider.
        return True, {"tool": action, "route": "execute", "message": "下一工具满足本机执行条件。"}
    return reject("工具依赖或观测条件不满足，已阻止此选择。")


def choose_next(state: State, runtime: Runtime[Context]):
    ctx = runtime.context
    ticket = Ticket.model_validate(state["turn"])
    # On cloud routes the worker always pauses, even if a local adapter is configured.
    if ctx.policy == "cloud" or ctx.decide is None:
        pick = Choice.model_validate(interrupt({"kind": "feedback", **ticket.model_dump()}))
        ctx.carried += pick.durationMs / 1000
    else:
        try:
            ctx.check(True)
        except RunStopped as e:
            return stopped(e.reason)
        pick = ctx.decide(ticket)
    if pick.decisionId != ticket.id:
        raise ValueError("选择与当前反馈不匹配")
    if pick.requested and not pick.problem:
        if not pick.usage:
            pick = pick.model_copy(update={"problem": "unmetered"})
        elif pick.usage.input + pick.usage.output > ticket.remainingTokens:
            pick = pick.model_copy(update={"problem": "budget"})
    if not pick.requested and not pick.problem:
        pick = pick.model_copy(update={"problem": "invalid"})
    try:
        ctx.check(True)
        accepted, consequence = authorize_choice(state, ctx, pick)
    except RunStopped as e:
        accepted, consequence = False, stopped(e.reason)
    entry = Judgement(
        **pick.model_dump(), accepted=accepted, applied=consequence["message"], feedback=ticket.feedback
    )
    event(
        ctx,
        state,
        "selection",
        ("已放行" if accepted else "未放行")
        + " · "
        + LABELS.get(pick.action, "无动作")
        + " · "
        + entry.applied,
        durationMs=pick.durationMs,
    )
    routing = state.get("routing", [])
    if ctx.cadence == "hybrid" and routing and routing[-1]["source"] == "model":
        latest = RouteRecord.model_validate(routing[-1])
        latest.selected = pick.action if accepted else None
        routing = [*routing[:-1], latest.model_dump()]
    return {
        "turn": None,
        "routing": routing,
        "choices": [*state.get("choices", []), entry.model_dump()],
        "status": "running",
        "elapsed": ctx.elapsed(),
        **consequence,
    }


def evaluate(state: State, runtime: Runtime[Context]):
    ctx = runtime.context
    if ctx.cadence != "hybrid" and ctx.policy != "deterministic" and needs_choice(state, ctx):
        return prepare_turn(state, ctx)
    if state["fault"]:
        if (
            state["fault"] == "transient"
            and ctx.version == "v3"
            and state["retries"] < ctx.limits.max_retries
        ):
            return {"action": "retry", "route": "replan"}
        return finish("failed", "工具故障，已停止。未把不完整结果作为成功结果。")
    if next_tool(state, ctx):
        return {"route": "plan"}
    if ctx.cadence == "hybrid" and state["findings"]:
        if (
            ctx.grant
            and ctx.revision_policy in {"current_view", "verified"}
            and not verification.active_check(state)
            and "lower_threshold" in allowed_changes(state, ctx)
        ):
            return {"route": "check_threshold", "elapsed": ctx.elapsed()}
        return resolve_preference(state, ctx)
    snapshots = [*state["snapshots"], snapshot(state)]
    issues = state["findings"]
    rows = state["current"]["rows"]
    failed = sum(bool(row.get("error")) for row in rows)
    event(ctx, state, "evaluated", f"已核验 {len(rows)} 条曲线，发现 {len(issues)} 个待检查项。")
    update = {"snapshots": snapshots, "elapsed": ctx.elapsed()}
    if ctx.version == "v3" and issues and state["replans"] < ctx.limits.max_replans:
        return {**update, "action": "assess", "route": "replan"}
    if failed == len(rows):
        return {**update, **finish("failed", "没有可用曲线，请检查采样点与范围。")}
    if failed or (issues and ctx.version == "v3"):
        return {**update, **finish("review", "保留原始测量，请人工检查异常曲线或未检出项。")}
    if ctx.grant and ctx.revision_policy in {"verify_only", "current_view", "verified"}:
        return {**update, "route": "check_final"}
    return {**update, **finish("succeeded", "已完成本机分析。")}


def check_node(state: State, runtime: Runtime[Context]):
    """Verifier is a checkpointed local gate. It never approves a measurement."""
    ctx = runtime.context
    final = state["route"] == "check_final"
    started = ctx.clock()
    try:
        ctx.check(True)
        if final:
            check = verification.final_check(state, ctx, Snapshot.model_validate(state["snapshots"][-1]))
        else:
            request = proposal_for(state, ctx, "lower_threshold")
            if not request or not ctx.grant or not authorization.permitted(state, ctx, request):
                return finish("review", "阈值修订条件已变化，未应用。")
            future = allowed_changes(state, ctx) if ctx.revision_policy == "verified" else []
            check = verification.inspect_cutoff(state, ctx, request, future)
        ctx.check(True)
    except RunStopped as stop:
        return stopped(stop.reason)
    except (ValueError, FloatingPointError, ArithmeticError):
        check = MeasurementCheck(
            cycle=state["replans"],
            kind="final" if final else "threshold",
            outcome="blocked",
            reason="数值核验未能完成，保留当前结果供人工复核。",
        )
    event(ctx, state, "verified", check.reason, durationMs=(ctx.clock() - started) * 1000)
    update = {
        "verification": [*state.get("verification", []), check.model_dump()],
        "elapsed": ctx.elapsed(),
    }
    if final:
        return {**update, **finish("succeeded" if check.outcome == "passed" else "review", check.reason)}
    return {**update, "route": "evaluate"}


def proposal_for(state: State, ctx: Context, action: str | None) -> Proposal | None:
    request = authorization.bounded_proposal(state, ctx, propose(state, action))
    return (
        verification.checked_proposal(state, request)
        if ctx.grant and ctx.revision_policy in {"current_view", "verified"}
        else request
    )


def allowed_changes(state: State, ctx: Context):
    p = ctx.recovery
    if (
        not p
        or state["fault"]
        or next_tool(state, ctx) is not None
        or state["replans"] >= min(p.maxChanges, ctx.limits.max_replans)
        or state["steps"] >= ctx.limits.max_steps
    ):
        return []
    options = []
    for k in ORDER:
        if p.locked(k) or k in state.get("changed", []):
            continue
        proposal = proposal_for(state, ctx, k)
        if proposal and (not ctx.grant or authorization.permitted(state, ctx, proposal)):
            options.append(k)
    return options


def resolve_preference(state: State, ctx: Context):
    if not ctx.recovery:
        return finish("failed", "缺少任务恢复设置。")
    strategy = ctx.comparison or ("rules" if ctx.policy == "deterministic" else "hybrid")
    available = allowed_changes(state, ctx)
    cutoff = (
        proposal_for(state, ctx, "lower_threshold")
        if ctx.grant and "lower_threshold" in available
        else None
    )
    record = (
        authorization.select(
            state, ctx, available, strategy, cutoff.plan.minProminencePct if cutoff else None
        )
        if ctx.grant
        else dispatch(
            ctx.recovery, available, {x["code"] for x in state["findings"]}, state["replans"], strategy
        )
    )
    check = verification.active_check(state)
    if check and check.outcome in {"blocked", "deferred"}:
        record.reason = check.reason if not available else check.reason + " " + record.reason
    route = [*state.get("routing", []), record.model_dump()]
    if record.source == "model":
        if ctx.policy == "deterministic":
            return finish("review", "本机策略未授权模型选择。")
        return {**prepare_turn(state, ctx), "routing": route}
    event(ctx, state, "evaluated", record.reason)
    update = {
        "routing": route,
        "snapshots": [*state["snapshots"], snapshot(state)],
        "elapsed": ctx.elapsed(),
    }
    if record.selected in available:
        return {**update, "route": "replan", "action": record.selected}
    if all(row.get("error") for row in state["current"]["rows"]):
        return {**update, **finish("failed", "所有曲线均无法测量。")}
    return {**update, **finish("review", record.reason)}


def propose(state: State, requested: str | None = None) -> Proposal | None:
    plan = Plan.model_validate(state["plan"])
    issues = [Finding.model_validate(x) for x in state["findings"]]

    def affected(*codes):
        return [x.index for x in issues if x.code in codes]

    strategy = state["strategy"]
    options = {}
    if (
        requested in (None, "expand_scope")
        and plan.scope == "viewport"
        and (targets := affected("truncated", "short_viewport"))
    ):
        kind = "expand_scope"
        plan.scope = "full"
        reason = "当前视口截断峰的侧翼或不足三个采样点。改为全程会重新计算全部可见曲线。"
    elif requested in (None, "use_correlation") and state["suggested"] and strategy == "maximum":
        kind = "use_correlation"
        strategy = "correlation"
        options = state["suggested"]
        targets = sorted(int(k) for k in options)
        reason = "最大峰对齐后的重叠质量不足，互相关诊断找到更高的匹配分数。确认后按候选位移重新计算。"
    elif requested in (None, "lower_threshold") and (
        weak := [f for f in issues if f.code == "weak_peaks" and f.value is not None]
    ):
        kind = "lower_threshold"
        targets = [f.index for f in weak]
        # The machine-generated proposal must be exactly what the user sees
        # and later approves. Avoid presenting binary floating-point residue.
        cutoff = float(format(min(f.value for f in weak) / 2, ".12g"))
        if not 0 < cutoff < plan.minProminencePct:
            return None
        plan.minProminencePct = cutoff
        reason = "检测到低于阈值的局部峰。按最弱候选突出度的一半建议新阈值，可能引入噪声，对全部曲线生效。"
    else:
        return None
    if signature(plan, strategy) in state["visited"]:
        return None
    return Proposal(
        id=uuid4().hex,
        kind=kind,
        reason=reason,
        plan=plan,
        strategy=strategy,
        affected=targets,
        candidateOffsets=options,
    )


def replan(state: State, runtime: Runtime[Context]):
    ctx = runtime.context
    if state["action"] == "retry":
        if state["steps"] >= ctx.limits.max_steps:
            return finish("failed", "工具调用预算不足，已停止。")
        event(ctx, state, "retry", "临时故障，在剩余预算中只重试失败工具。", tool=state["tool"])
        return {"route": "plan", "retries": state["retries"] + 1, "fault": "", "elapsed": ctx.elapsed()}
    if ctx.cadence == "hybrid" and state["action"] not in allowed_changes(state, ctx):
        return finish("review", "调整已被锁定或不再可行。")
    proposal = proposal_for(state, ctx, None if state["action"] == "assess" else state["action"])
    if not proposal or state["steps"] >= ctx.limits.max_steps:
        if all(r.get("error") for r in state["current"]["rows"]):
            return finish("failed", "全部曲线均无法测量。")
        return finish("review", "没有可安全自动执行的调整，保留现有结果供人工复核。")
    event(ctx, state, "proposed", proposal.reason)
    if ctx.grant:
        if (
            ctx.revision_policy in {"current_view", "verified"}
            and proposal.kind == "lower_threshold"
            and not verification.active_check(state)
        ):
            return finish("review", "缺少本轮预检，未降低突出度。")
        try:
            ctx.check(True)
        except RunStopped as stop:
            return stopped(stop.reason)
        if ctx.cadence != "hybrid" or not authorization.permitted(state, ctx, proposal):
            return finish("review", "修订超出本任务授权，未执行。")
        return apply_revision(state, ctx, proposal, automatic=True)
    return {
        "proposal": proposal.model_dump(),
        "route": "confirm",
        "status": "waiting",
        "message": proposal.reason,
        "elapsed": ctx.elapsed(),
    }


def resume_measurement(state: State, ctx: Context, request: Proposal):
    """Carry over only immutable prerequisites, never an old peak or area."""
    previous = Measurement.model_validate(state["current"])
    original = Plan.model_validate(state["plan"])
    same_scope = original.scope == request.plan.scope
    healthy = all(not row.error for row in previous.rows)
    reuse_inputs = bool(
        ctx.grant
        and ctx.revision_policy in ("selective", "aware", "verify_only", "current_view", "verified")
    )
    if (
        same_scope
        and healthy
        and request.kind == "lower_threshold"
        and (
            reuse_inputs
            or all(issue["code"] in {"weak_peaks", "empty_signal"} for issue in state["findings"])
        )
    ):
        previous.trace = [
            step for step in previous.trace if step.tool in ("read", "align", "align_correlation")
        ]
    elif (
        same_scope
        and healthy
        and (reuse_inputs or original.scope == "full")
        and request.kind == "use_correlation"
    ):
        previous.trace = [step for step in previous.trace if step.tool == "read"]
        for row, curve in zip(previous.rows, ctx.data.curves, strict=True):
            row.xOffset = curve.xOffset
            if row.alignment == "aligned":
                row.alignment = "skipped"
    else:
        return fresh(ctx.data)
    previous.summary = None
    for row in previous.rows:
        row.peaks = []
        row.totalArea = None
    return previous


def confirm(state: State, runtime: Runtime[Context]):
    ctx = runtime.context
    request = Proposal.model_validate(state["proposal"])
    response = Respond.model_validate(interrupt(request.model_dump()))
    if request.id != response.decisionId:
        raise ValueError("确认已过期")
    if response.action == "keep":
        return finish("review", "已按用户选择保留原测量，未应用建议。")
    if ctx.cadence == "hybrid" and request.kind not in allowed_changes(state, ctx):
        return finish("review", "恢复条件已变更，未应用此项调整。")
    return apply_revision(state, ctx, request, automatic=False)


def apply_revision(state: State, ctx: Context, request: Proposal, *, automatic: bool):
    sig = signature(request.plan, request.strategy)
    if sig in state["visited"] or state["replans"] >= ctx.limits.max_replans:
        return finish("review", "计划重复或已达到调整上限。")
    measurement = resume_measurement(state, ctx, request)
    reused = [t.tool for t in measurement.trace]
    # A lower cutoff cannot fix low-confidence alignment. If alignment was
    # reused, carry that finding and rerun its diagnosis after the new peaks.
    retained = (
        [issue for issue in state["findings"] if issue["code"] == "low_alignment"]
        if "align" in reused or "align_correlation" in reused
        else []
    )
    prefix = "已按本任务预授权修改。" if automatic else "已确认修改。"
    event(ctx, state, "replanned", prefix + f"保留初始结果，复用 {len(reused)} 个未受影响的步骤。")
    return {
        **(
            {"automatic": [*state.get("automatic", []), authorization.audit(state, ctx, request)]}
            if automatic
            else {}
        ),
        "plan": request.plan.model_dump(),
        "strategy": request.strategy,
        "offsets": request.candidateOffsets or state["offsets"],
        "replans": state["replans"] + 1,
        "changed": [*state.get("changed", []), request.kind],
        "suggested": {},
        "current": measurement.model_dump(),
        "reused": reused,
        "findings": retained,
        "proposal": None,
        "status": "running",
        "last": None,
        "visited": [*state["visited"], sig],
        "route": "plan",
        "message": "正在按已确认计划重新测量。",
        "elapsed": ctx.elapsed(),
    }


def build_graph(saver):
    graph = StateGraph(State, context_schema=Context)
    for name, node in (
        ("plan", planner),
        ("execute", executor),
        ("observe", observe),
        ("evaluate", evaluate),
        ("check_threshold", check_node),
        ("check_final", check_node),
        ("choose", choose_next),
        ("replan", replan),
        ("confirm", confirm),
    ):
        graph.add_node(name, node)
    graph.add_edge(START, "plan")

    def route(s: State):
        return s["route"]

    for node, targets in {
        "plan": ["execute", "evaluate"],
        "execute": ["observe"],
        "evaluate": ["plan", "replan", "choose", "check_threshold", "check_final"],
        "check_threshold": ["evaluate"],
        "check_final": [],
        "choose": ["execute", "replan"],
        "replan": ["plan", "confirm"],
        "confirm": ["plan"],
    }.items():
        graph.add_conditional_edges(node, route, {**{k: k for k in targets}, "end": END})
    graph.add_edge("observe", "evaluate")
    return graph.compile(checkpointer=saver)


def thread_config(identity: str):
    return {"configurable": {"thread_id": identity}, "recursion_limit": 192}


def public_output(state: State) -> dict:
    return {
        **{k: state.get(k) for k in ("steps", "retries", "replans", "snapshots", "proposal", "turn")},
        "choices": state.get("choices", []),
        "routing": state.get("routing", []),
        "automatic": state.get("automatic", []),
        "verification": state.get("verification", []),
    }
