"""Validated wire contracts for planning, tasks and SSE."""

from typing import Literal

from pydantic import Field, model_validator

from .decisions import Cadence, Judgement, Policy, Ticket
from .preferences import Recovery, RouteRecord
from .schemas_base import Decision, Issue, Mode, Pair, Reply, Status, Strategy
from .schemas_base import Key as Key
from .schemas_base import Plan as Plan
from .schemas_base import Scope as Scope
from .schemas_base import Skill as Skill
from .schemas_base import Strict as Strict
from .schemas_base import Tool as Tool
from .schemas_base import Usage as Usage


class Approval(Strict):
    host: str = Field(min_length=1, max_length=255)
    model: str | None = Field(default=None, max_length=160)
    intent: str = Field(min_length=1, max_length=2048)


class PlanRequest(Strict):
    instruction: str = Field(min_length=1, max_length=300)
    mode: Mode
    approval: Approval | None = None

    @model_validator(mode="after")
    def check_approval(self):
        if self.mode != "cloud" and "approval" in self.model_fields_set:
            raise ValueError("Unexpected authorization")
        return self


class Planned(Strict):
    mode: Mode
    plan: Plan


class Receipt(Strict):
    mode: Literal["rules", "ollama", "cloud"]
    attempts: int = Field(ge=0)
    durationMs: int = Field(ge=0)
    usage: Usage | None = None
    costUsd: float | None = Field(default=None, ge=0)


class MethodView(Strict):
    id: int
    createdAt: int
    plan: Plan


class Methods(Strict):
    methods: list[MethodView]


class Saved(Strict):
    method: MethodView


class Curve(Strict):
    data: list[Pair] = Field(max_length=100_000)
    xOffset: float
    locked: bool


class AnalysisInput(Strict):
    plan: Plan
    viewport: Pair
    curves: list[Curve] = Field(min_length=1, max_length=128)

    @model_validator(mode="after")
    def check_limits(self):
        if sum(len(c.data) for c in self.curves) > 200_000:
            raise ValueError("Too many data points")
        if self.plan.scope == "viewport" and self.viewport[0] >= self.viewport[1]:
            raise ValueError("Empty viewport")
        if self.plan.align and len(self.curves) < 2:
            raise ValueError("Missing reference")
        return self


class CreateTask(Strict):
    requestId: Key
    confirmLocal: Literal[True]
    policy: Policy = "deterministic"
    cadence: Cadence = "branch"
    recovery: Recovery | None = None
    analysis: AnalysisInput

    @model_validator(mode="before")
    @classmethod
    def confirm(cls, v):
        if not isinstance(v, dict) or v.get("confirmLocal") is not True:
            raise ValueError("Local execution requires explicit consent")
        return v


class Peak(Strict):
    left: int
    apex: int
    right: int
    height: float
    prominence: float
    area: float | None = None
    areaPct: float | None = None


class Row(Strict):
    index: int
    pointCount: int
    xOffset: float
    alignment: Literal["reference", "locked", "aligned", "skipped"] | None = None
    peaks: list[Peak] = Field(default_factory=list)
    totalArea: float | None = None
    error: str | None = None
    failedAt: Tool | None = None


class ToolRun(Strict):
    tool: Tool
    succeeded: int
    skipped: int
    failed: int


class Totals(Strict):
    peakCount: int
    failures: int
    empty: int


class Measurement(Strict):
    rows: list[Row]
    trace: list[ToolRun]
    summary: Totals | None = None


class Finding(Strict):
    code: Issue
    index: int
    value: float | None = None


class Observation(Strict):
    tool: Tool
    succeeded: int
    skipped: int
    failed: int
    peaks: int
    findings: list[Finding] = Field(default_factory=list)


class Difference(Strict):
    index: int
    peakDelta: int
    offsetDelta: float
    areaDelta: float | None = None


class Snapshot(Strict):
    plan: Plan
    strategy: Strategy
    measurement: Measurement
    findings: list[Finding]
    differences: list[Difference] = Field(default_factory=list)
    reusedTools: list[Tool] = Field(default_factory=list)


class Proposal(Strict):
    id: Key
    kind: Decision
    reason: str
    plan: Plan
    strategy: Strategy
    affected: list[int]
    candidateOffsets: dict[str, float] = Field(default_factory=dict)


class Respond(Strict):
    decisionId: Key
    action: Reply


class Event(Strict):
    seq: int
    at: int
    kind: Literal[
        "queued",
        "running",
        "planned",
        "tool",
        "observed",
        "evaluated",
        "retry",
        "proposed",
        "decision",
        "replanned",
        "consult",
        "selection",
        "waiting",
        "succeeded",
        "review",
        "failed",
        "cancelled",
        "recovery",
    ]
    message: str
    step: int = 0
    tool: Tool | None = None
    durationMs: float | None = None
    observation: Observation | None = None


class TaskInfo(Strict):
    id: Key
    sessionId: Key
    status: Status
    revision: int
    createdAt: int
    updatedAt: int
    initialPlan: Plan
    canRecover: bool
    policy: Policy = "deterministic"
    cadence: Cadence = "branch"
    recovery: Recovery | None = None


class TaskView(TaskInfo):
    routing: list[RouteRecord] = Field(default_factory=list)
    snapshots: list[Snapshot]
    proposal: Proposal | None = None
    turn: Ticket | None = None
    consulting: bool = False
    choices: list[Judgement] = Field(default_factory=list)
    events: list[Event]
    steps: int
    retries: int
    replans: int
    message: str


class TaskList(Strict):
    tasks: list[TaskInfo]
