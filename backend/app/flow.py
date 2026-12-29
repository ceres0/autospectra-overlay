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

from .numeric import Signal
from .schemas import (
    AnalysisInput,
    Difference,
    Finding,
    Measurement,
    Observation,
    Plan,
    Proposal,
    Respond,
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


@dataclass
class Context:
    data: AnalysisInput
    version: Version = "v3"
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
    )


def finish(status, message):
    return {"status": status, "message": message, "route": "end", "proposal": None}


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


def evaluate(state: State, runtime: Runtime[Context]):
    ctx = runtime.context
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
    return {**update, **finish("succeeded", "已完成本机分析。")}


def propose(state: State) -> Proposal | None:
    plan = Plan.model_validate(state["plan"])
    issues = [Finding.model_validate(x) for x in state["findings"]]

    def affected(*codes):
        return [x.index for x in issues if x.code in codes]

    strategy = state["strategy"]
    options = {}
    if plan.scope == "viewport" and (targets := affected("truncated", "short_viewport")):
        kind = "expand_scope"
        plan.scope = "full"
        reason = "当前视口截断峰的侧翼或不足三个采样点。改为全程会重新计算全部可见曲线。"
    elif state["suggested"] and strategy == "maximum":
        kind = "use_correlation"
        strategy = "correlation"
        options = state["suggested"]
        targets = sorted(int(k) for k in options)
        reason = "最大峰对齐后的重叠质量不足，互相关诊断找到更高的匹配分数。确认后按候选位移重新计算。"
    elif weak := [f for f in issues if f.code == "weak_peaks" and f.value is not None]:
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
    proposal = propose(state)
    if not proposal or state["steps"] >= ctx.limits.max_steps:
        if all(r.get("error") for r in state["current"]["rows"]):
            return finish("failed", "全部曲线均无法测量。")
        return finish("review", "没有可安全自动执行的调整，保留现有结果供人工复核。")
    event(ctx, state, "proposed", proposal.reason)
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
    if (
        same_scope
        and healthy
        and request.kind == "lower_threshold"
        and all(issue["code"] in {"weak_peaks", "empty_signal"} for issue in state["findings"])
    ):
        previous.trace = [
            step for step in previous.trace if step.tool in ("read", "align", "align_correlation")
        ]
    elif same_scope and healthy and original.scope == "full" and request.kind == "use_correlation":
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
    sig = signature(request.plan, request.strategy)
    if sig in state["visited"] or state["replans"] >= ctx.limits.max_replans:
        return finish("review", "计划重复或已达到调整上限。")
    measurement = resume_measurement(state, ctx, request)
    reused = [t.tool for t in measurement.trace]
    event(ctx, state, "replanned", f"已确认修改。保留初始结果，复用 {len(reused)} 个未受影响的步骤。")
    return {
        "plan": request.plan.model_dump(),
        "strategy": request.strategy,
        "offsets": request.candidateOffsets or state["offsets"],
        "replans": state["replans"] + 1,
        "suggested": {},
        "current": measurement.model_dump(),
        "reused": reused,
        "findings": [],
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
        "evaluate": ["plan", "replan"],
        "replan": ["plan", "confirm"],
        "confirm": ["plan"],
    }.items():
        graph.add_conditional_edges(node, route, {**{k: k for k in targets}, "end": END})
    graph.add_edge("observe", "evaluate")
    return graph.compile(checkpointer=saver)


def thread_config(identity: str):
    return {"configurable": {"thread_id": identity}, "recursion_limit": 160}


def public_output(state: State) -> dict:
    return {k: state.get(k) for k in ("steps", "retries", "replans", "snapshots", "proposal")}
