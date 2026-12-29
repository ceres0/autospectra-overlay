"""Execution policy boundary. Only bounded categorical observations reach a model."""

from __future__ import annotations

from typing import Literal, get_args

from pydantic import Field

from .preferences import PriorityFeedback
from .schemas_base import Issue, Key, Scope, Skill, Strict, Tool, Usage

Policy = Literal["deterministic", "ollama", "cloud"]
Cadence = Literal["branch", "step", "hybrid"]
Action = Literal[
    "align",
    "align_correlation",
    "detect",
    "integrate",
    "summarize",
    "diagnose_shift",
    "retry_tool",
    "lower_threshold",
    "expand_scope",
    "use_correlation",
    "finish",
    "review",
    "stop",
]
ACTIONS = get_args(Action)
Fault = Literal["none", "transient", "permanent"]
ModelFault = Literal["unavailable", "invalid", "timeout", "budget", "declined", "unmetered"]


LABELS = {
    "align": "按最大峰对齐",
    "align_correlation": "执行已批准的互相关对齐",
    "detect": "检测峰",
    "integrate": "计算面积",
    "summarize": "汇总结果",
    "diagnose_shift": "检查互相关匹配",
    "retry_tool": "重试失败工具",
    "lower_threshold": "申请降低阈值",
    "expand_scope": "申请扩大视口到全程",
    "use_correlation": "申请切换为互相关位移",
    "finish": "成功结束",
    "review": "保留结果人工复核",
    "stop": "失败停止",
}
ISSUES = {
    "invalid_curve": "曲线无效",
    "invalid_reference": "参考曲线无效",
    "low_alignment": "最大峰匹配不可靠",
    "empty_signal": "无峰且无可用候选",
    "weak_peaks": "存在低于阈值的候选峰",
    "short_viewport": "视口内采样不足",
    "truncated": "视口边界截断峰",
    "insufficient_samples": "原始采样不足",
    "numeric_error": "数值异常",
    "ambiguous_shift": "诊断后仍不可靠",
}
TOOLS = {"read": "读取", **LABELS}
assert set(LABELS) == set(ACTIONS)


class Feedback(Strict):
    # This is deliberately a smaller type than an Observation. No arbitrary
    # strings, identifiers, measurements, error messages, counts or thresholds.
    goal: Skill
    scope: Scope
    alignment: Literal["off", "maximum", "correlation", "unavailable"]
    last: Tool
    completed: list[Tool] = Field(max_length=7)
    viability: Literal["all", "partial", "none"]
    peaks: Literal["unknown", "present", "empty"]
    findings: list[Issue] = Field(max_length=10)
    alternative: bool
    fault: Fault
    mayRetry: bool
    mayRevise: bool
    preference: PriorityFeedback | None = None

    def message(self) -> str:
        if self.fault != "none":
            cause = "临时故障" if self.fault == "transient" else "永久故障"
            retry = "可用" if self.mayRetry else "耗尽"
            return f"故障步骤：{TOOLS[self.last]}\n故障类型：{cause}\n重试预算：{retry}"
        fields = [
            (
                "任务",
                {"inspect": "读取概况", "detect": "找峰", "integrate": "积分", "report": "积分并汇总"}[
                    self.goal
                ],
            ),
            ("范围", "全程" if self.scope == "full" else "视口"),
            (
                "对齐",
                {
                    "maximum": "按最大峰",
                    "correlation": "已批准互相关",
                    "off": "无需",
                    "unavailable": "不可用",
                }[self.alignment],
            ),
            ("已完成", "、".join(TOOLS[k] for k in self.completed) or "无"),
            ("有效曲线", {"all": "全部", "partial": "仅部分可用", "none": "没有有效曲线"}[self.viability]),
        ]
        if self.peaks != "unknown":
            fields.append(("检测", "有峰" if self.peaks == "present" else "未检出"))
        if self.findings:
            if not self.mayRevise:
                fields.append(("修订预算", "耗尽"))
            fields.append(("质量反馈", "、".join(ISSUES[k] for k in self.findings)))
        if self.alternative:
            fields.append(("互相关检查", "得到可靠替代位移"))
        if self.last == "read" and self.viability != "all":
            fields.append(("读取结果", "全部读取失败" if self.viability == "none" else "仍有可分析的曲线"))
        message = "\n".join(f"{name}：{value}" for name, value in fields)
        return message if self.preference is None else message + "\n" + self.preference.message()


class Ticket(Strict):
    id: Key
    feedback: Feedback
    preview: str
    remainingTokens: int = Field(ge=0)
    remainingMs: int = Field(ge=0)


class Choice(Strict):
    decisionId: Key
    action: Action | None = None
    problem: ModelFault | None = None
    usage: Usage | None = None
    durationMs: int = Field(ge=0)
    requested: bool
    model: str = Field(max_length=160, default="")
    costUsd: float | None = Field(default=None, ge=0)


class Judgement(Choice):
    accepted: bool
    applied: str = Field(max_length=96)
    feedback: Feedback


class Authorize(Strict):
    decisionId: Key
    command: Literal["ask", "stop"]
    host: str | None = Field(default=None, max_length=255)
    model: str | None = Field(default=None, max_length=160)
    preview: str | None = Field(default=None, max_length=2048)


def project(state: dict, data, retries: int, replans: int) -> Feedback:
    rows = state["current"]["rows"]
    valid = [r for r in rows if not r.get("error")]
    done = [t["tool"] for t in state["current"]["trace"]]
    plan = state["plan"]
    kind = "off"
    if plan["align"]:
        kind = state["strategy"]
        if rows[-1].get("error") or not any(
            not r.get("error") and not data.curves[i].locked for i, r in enumerate(rows[:-1])
        ):
            kind = "unavailable"
    found = "unknown" if "detect" not in done else "present" if any(r["peaks"] for r in valid) else "empty"
    return Feedback(
        goal=plan["skill"],
        scope=plan["scope"],
        alignment=kind,
        last=state["tool"],
        completed=done,
        viability="none" if not valid else "all" if len(valid) == len(rows) else "partial",
        peaks=found,
        findings=sorted({i["code"] for i in state["findings"]}),
        alternative=bool(state["suggested"]),
        fault=state["fault"] or "none",
        mayRetry=state["retries"] < retries,
        mayRevise=state["replans"] < replans,
    )
