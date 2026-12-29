"""Controlled vocabulary for recovery priorities, independent of numerical plans."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Literal

from pydantic import Field, field_validator

from .schemas_base import Decision, Issue, Strict

# Only domain terms and connectives. Unknown substrings are not removed.
# The local and remote selectors receive the same reconstructed phrase.
WORDS = frozenset(
    """
完整 原本 改善 全部 所有 主要 尽量 本次 这次 这一轮 只 限 先 首先 优先 优先级 最 优先考虑 重视 考虑 在意 关心 想 要 想要
保持 保留 维持 不改 现有 原样 现状 原来 结果 现有结果 不调整 不改变 改变 更换 调整 复核 人工 交 留 看 给 我 先不管
若 如果 假如 只要 除非 即使 则 否则 要是 当 存在 没有 还 有 出现 都 也 只在 还有 或者 或 和 以及 时 才 同时
宁愿 宁可 暂时 宁愿先 与 相比 更 看重 重要 不要 但 做不到 优先于 其次 最后 然后 再 可以 等 可以等 放在
的 是 了 着 就 在 上 下 中 内 外 把 将 先后 不 没 能 不能 给我 怎么 需要 能否 是否 有没有 能用 用 不可用
前者 后者 其余 其他 帮我 问题 处理 解决 顾 顾及 只顾 照顾 主要精力 优先级 别
对齐 校正 横向 偏差 位置 一致性 重合 叠准 重叠 时间 保留时间 位移 替代 可靠 互相关 参考 曲线 参考曲线
损坏 坏 失效 无效 异常 可用 失败 不可靠 质量 视口 视窗 区间 窗口 范围 选中 选中的 当前 全程 原范围 扩大
补齐 补全 补算 补足 保住 恢复 缺口 积分 面积 覆盖 边界 边缘 截断 切掉 被 峰尾 两侧 峰形 峰 峰面积 完整性
微弱 弱 信号 弱峰 弱信号 小峰 候选 候选峰 检出 检测 漏检 漏掉 找回 找出来 灵敏度 敏感度 阈值 降低 以下 减少
低于 看到 之 多 少 算 少算 算完整 才能 相对 需要 先不 先不管
""".split()
)
MAX_WORD = max(map(len, WORDS))
A = "expand_scope"
B = "lower_threshold"
C = "use_correlation"
H = "review"
ORDER: tuple[Decision, ...] = (A, C, B)
Resolution = Literal["expand_scope", "lower_threshold", "use_correlation", "review"]
MODE_LABELS = {A: "扩大范围", B: "降低阈值", C: "切换位移", H: "人工复核"}


def rebuild(value: str) -> str:
    normal = unicodedata.normalize("NFKC", value)
    text = re.sub(r"\s+", "", normal).replace("。", ",").replace("、", ",").strip(",")
    if not text:
        if value.strip():
            raise ValueError("缺少恢复目标")
        return ""
    if len(text) > 96:
        raise ValueError("恢复要求过长")
    text = text.replace(",", "，")
    allowed = WORDS | {"，"}
    words = [None] * (len(text) + 1)
    words[-1] = ""
    for i in reversed(range(len(text))):
        for j in range(min(len(text), i + MAX_WORD), i, -1):
            if words[j] is not None and text[i:j] in allowed:
                words[i] = text[i:j]
                break
    parts = []
    pos = 0
    while pos < len(text):
        word = words[pos]
        if not word:
            raise ValueError("恢复偏好包含未识别的词语。请使用预设或已支持的分析目标。")
        parts.append(word)
        pos += len(word)
    return " ".join(parts)


class Recovery(Strict):
    brief: str = Field(default="", max_length=192)
    lockScope: bool = False
    lockThreshold: bool = False
    lockAlignment: bool = False
    maxChanges: int = Field(default=2, ge=0, le=3)

    @field_validator("brief")
    @classmethod
    def safe(cls, value):
        return rebuild(value)

    def locked(self, action: str) -> bool:
        return {A: self.lockScope, B: self.lockThreshold, C: self.lockAlignment}.get(action, False)

    def compact(self):
        return self.brief.replace(" ", "")


class PriorityFeedback(Strict):
    settings: Recovery
    changed: list[Decision] = Field(max_length=2)
    resolveAll: bool = Field(default=False, exclude_if=lambda enabled: not enabled)

    def message(self):
        p = self.settings
        pieces = [
            "本轮偏好：" + (rebuild(p.brief) or "没有额外偏好"),
            "禁止修改：" + ("、".join(MODE_LABELS[k] for k in ORDER if p.locked(k)) or "无"),
            "已批准过：" + ("、".join(MODE_LABELS[k] for k in self.changed) or "无"),
            "剩余修订机会：" + ("最后一次" if p.maxChanges - len(self.changed) == 1 else "可分次处理"),
        ]
        if self.resolveAll:
            pieces.append("目标是解决全部可恢复问题，偏好只用于排序。优先项已完成时继续处理其他异常。")
        return "\n".join(pieces)


class RouteRecord(Strict):
    source: Literal["fixed", "rules", "model", "unresolved", "guard"]
    available: list[Decision]
    selected: Resolution | None = None
    reason: str = Field(max_length=120)
    cycle: int = Field(ge=0)


@dataclass(frozen=True)
class Rank:
    order: tuple[Resolution, ...]
    reason: str
    confident: bool = True


# Rank goals, never write parameter values. Resolve ordering, conjunctions,
# explicit alternatives and simple conditions before requesting any provider.
TOPICS = {
    A: re.compile("边界|截断|视口|范围|峰尾|峰形|两侧|面积|积分|边缘|区间|切掉"),
    B: re.compile("弱峰|微弱|小峰|漏检|弱信号|阈值|灵敏度|敏感度|检出|漏掉"),
    C: re.compile("对齐|位移|横向|位置|重合|时间|叠准|互相关|校正"),
    H: re.compile("人工|复核|维持现状|保留现状|保持原样|不调整|不改动"),
}
COMPLEX = re.compile(
    "宁愿|宁可|相比|除非|尽量|不管|做不到|不能|更看重|更在意|只要|即使|假如|否则|如果|只在|前者|后者|若|但"
)


def concepts(text: str) -> list[Resolution]:
    hits = []
    for key, rx in TOPICS.items():
        if m := rx.search(text):
            hits.append((m.start(), key))
    return [k for _, k in sorted(hits)]


def truth(term: str, issues: set[Issue], alternative: bool) -> bool | None:
    """Classify a single observable condition. A compound predicate can remain unresolved."""
    if re.search("和|或者|以及|同时", term):
        return None
    if re.search("无效|异常|损坏|坏曲线|不能用|不可用", term):
        applies = bool(
            {"invalid_curve", "invalid_reference", "insufficient_samples", "numeric_error"} & issues
        )
    elif re.search("截断|切掉|边界", term):
        applies = bool({"truncated", "short_viewport"} & issues)
    elif re.search("弱峰|弱信号", term):
        applies = "weak_peaks" in issues
    elif re.search("替代位移|可靠位移", term):
        applies = alternative
    elif re.search("位置|对齐", term):
        applies = "low_alignment" in issues
    else:
        return None
    return not applies if "没有" in term else applies


def branch_of(text: str, issues: set[Issue], alternative: bool) -> str | None:
    # Handle ordinary conditional clauses explicitly. Do not infer a default
    # preference for cases not covered by the user's condition.
    if concession := re.fullmatch(r"即使.+?，也(.+)", text):
        return concession[1]
    if unless := re.fullmatch(r"除非(.+?)，否则(.+)", text):
        value = truth(unless[1], issues, alternative)
        if value is None:
            return None
        return "交人工复核" if value else unless[2]
    if single := re.fullmatch(r"只要(.+?)，?就(.+)", text):
        value = truth(single[1], issues, alternative)
        if value is None:
            return None
        return single[2] if value else "交人工复核"
    if exclusive := re.fullmatch(r"只在(.+?)时才(.+?)，否则(.+)", text):
        value = truth(exclusive[1], issues, alternative)
        if value is None:
            return None
        return exclusive[2] if value else exclusive[3]
    match = re.fullmatch(r"(?:若|如果|假如|当)(.+?)(?:就|则|时，?)(.+?)，?否则(.+)", text)
    if not match:
        return None
    condition, yes, no = match.groups()
    applies = truth(condition, issues, alternative)
    if applies is None:
        return None
    return yes if applies else no


def dominant_goal(text: str) -> str | None:
    """Reduce a single contrast when its second clause asserts one clear goal.

    Compound negatives and nested conditions require a separate decision.
    """
    parts = text.split("，")
    if len(parts) != 2:
        return None
    first, second = parts
    if not re.search("但更|宁愿|宁可|不管|更看重|更在意", text):
        return None
    if re.search("不|若|否则|除非|或者|只在|不能|别", second) or len(concepts(second)) != 1:
        return None
    preference = re.fullmatch(r"但更(?:看重|在意)(.+)", second)
    if preference and first and "不" not in first:
        return preference[1]
    if first.startswith(("宁愿", "宁可")) and second.startswith(("也要", "也先")):
        return second[2:]
    if first.startswith(("先不管", "暂时不管")) and re.match("把.*放在|先|优先", second):
        return second
    return None


def priority(text: str, issues: set[Issue], alternative: bool = False) -> Rank:
    if not text:
        return Rank(ORDER, "未指定偏好，沿用本机恢复顺序。")
    reason = "明确目标或顺序"
    conditioned = branch_of(text, issues, alternative)
    if conditioned:
        reason = "按观测判断条件分支"
        text = conditioned
    if primary := dominant_goal(text):
        text = primary
        reason = "按让步后明确的主要目标选择"
    if ordinal := re.fullmatch(r"(.+?)和(.+?)，.*?(前者|后者)", text):
        first, second, which = ordinal.groups()
        pair = concepts(first) + concepts(second)
        if len(pair) == 2 and pair[0] != pair[1]:
            return Rank((pair[int(which == "后者")],), "已解析前后指代")
    if fallback := re.search("(?:不能(?:扩大|调整|改变|降低|对齐)|做不到)就(.+)", text):
        text = text[: fallback.start()] + "，再" + fallback[1]
        reason = "按可行性依次检查主目标和备选"
    if "尽量不改变" in text and "，优先" in text:
        text = text.split("，优先", 1)[1]
    if re.search("保持|保留|维持", text.replace("保留时间", "")) and not concepts(text) == [H]:
        return Rank((), "保留要求不等于调整授权。请确认禁止修改项。", False)
    if COMPLEX.search(text) or re.search("或者|先不管|暂时不管|相对|先后|优先于", text):
        return Rank((), "存在比较、条件或指代，规则未能确定优先级。", False)
    ordered = []
    for clause in re.split(r"再|其次|最后|然后|，", text):
        found = concepts(clause)
        if len(found) > 1 or re.search("不|别|暂时", clause) and not found == [H]:
            return Rank((), "同一句中有多个目标或否定条件。", False)
        for code in found:
            if code not in ordered:
                ordered.append(code)
    if not ordered:
        return Rank((), "没有可识别的恢复目标。", False)
    return Rank(tuple(ordered), reason + "。")


def dispatch(
    prefs: Recovery,
    available: list[Decision],
    issues: set[Issue],
    cycle: int,
    strategy: Literal["fixed", "rules", "model", "hybrid"],
) -> RouteRecord:
    def record(source, selected, reason):
        return RouteRecord(
            source=source, available=available, selected=selected, reason=reason, cycle=cycle
        )

    if not available:
        return record("guard", H, "无满足观测、锁定和预算要求的调整。")
    if strategy == "fixed":
        return record("fixed", available[0], "按当前固定恢复顺序选择可行项。")
    if strategy == "model":
        return record("model", None, "对照组将每次可行的修订取舍交给模型。")
    if not prefs.brief:
        return record("fixed", available[0], "未指定偏好，按本机恢复顺序选择。")
    rank = priority(prefs.compact(), issues, C in available)
    if rank.confident:
        suggested = next((k for k in rank.order if k in available or k == H), H)
        return record(
            "rules",
            suggested,
            rank.reason if suggested in rank.order else "明确目标已实现或受限，保留复核。",
        )
    if strategy == "hybrid":
        return record("model", None, rank.reason)
    return record("unresolved", H, rank.reason + "保留原结果，请人工复核。")
