"""Rebuild offline receipts from fixed benchmark output. No provider or user workspace access."""

from __future__ import annotations

import argparse
import csv
import json
from html import escape
from pathlib import Path

from .loops import DIGESTS, VERSIONS, load, score, summarize

TOOLS = {
    "read": "读取",
    "align": "最大峰对齐",
    "align_correlation": "互相关对齐",
    "diagnose_shift": "互相关诊断",
    "detect": "识峰",
    "integrate": "积分",
    "summarize": "汇总",
}
NAMES = {"v1": "V1 固定", "v2": "V2 动态", "v3": "V3 评估恢复"}
STATUS = {"failed": "停止", "review": "复核", "cancelled": "取消", "succeeded": "成功"}
ACTIONS = {
    "lower_threshold": "建议降低阈值",
    "expand_scope": "建议扩大范围",
    "use_correlation": "建议切换互相关",
}
MODES = {
    "local": "本机 Ollama 实测",
    "smart-cloud": "云端 Flash 实测",
    "replay": "云端返回回放",
    "fixture": "模拟返回",
}
COLUMNS = {
    "passed": "完整通过",
    "completion": "应成功任务完成",
    "unsafe": "误报成功",
    "recovery": "恢复成功",
    "toolOrder": "工具与顺序",
    "parameters": "参数一致",
    "numbers": "数值一致",
    "replanning": "重规划正确",
    "unnecessaryRetry": "无效重试",
    "human": "人工介入",
}
FAMILIES = {
    "basic_report": "双峰与峰间距",
    "basic_read": "独立读取与检测",
    "shifted_max": "确定性对齐",
    "weak_full": "候选低于阈值",
    "sliced_flanks": "峰侧翼被截断",
    "ambiguous_shift": "相邻主峰不一致",
    "flat_trace": "平坦信号",
    "invalid_axis": "时间轴异常",
    "retry_detect": "检测短暂失败或超出重试",
    "permanent_read": "读取永久失败",
    "deny_scope": "拒绝扩大范围",
    "interrupt_limit": "工具步数耗尽",
    "cancel_before_detect": "检测前取消",
    "short_region": "视口采样不足",
    "restore_confirmation": "重启后确认",
    "partial_flat": "部分曲线平坦",
    "nonuniform_grid": "非等距积分",
    "plateau_corrected": "平顶峰扣基线",
    "locked_reference": "锁定目标曲线",
    "decimal_roi": "小数端点与横移",
    "drift_masked": "漂移背景下的弱峰",
    "batch_weak": "多曲线共同阈值",
    "broad_shoulders": "宽峰侧翼截断",
    "tiny_viewport": "极窄视口与重启",
    "reverse_displacement": "主峰反转与位移修正",
    "refuse_alternate": "拒绝替代位移",
    "decline_lower": "拒绝降低阈值",
    "undersampled_raw": "原始点不足",
    "corrupt_reference": "参考曲线损坏",
    "multiple_bad": "整批时间轴异常",
    "linear_no_peak": "单调无峰信号",
    "retry_integrate": "积分工具短时故障",
    "retry_summary": "汇总中断重试",
    "fatal_integration": "不可重试的积分错误",
    "exhausted_retries": "重试预算耗尽",
    "cancel_late": "汇总前取消",
    "disabled_replan": "禁止自动重规划",
    "deadline_hit": "计算截止时间到达",
}


def ratio(m):
    return f"{m['n']} / {m['total']}" if m["total"] else "未测"


def timings(s):
    return "—" if not s["p50"] else f"{s['p50']:g} / {s['p95']:g}"


def table(headers, rows):
    head = "".join(f"<th>{escape(str(v))}</th>" for v in headers)
    body = "".join("<tr>" + "".join(f"<td>{escape(str(v))}</td>" for v in row) + "</tr>" for row in rows)
    return f'<div class="scroll"><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>'


def signal(example):
    lines = []
    for j, c in enumerate(example["input"]["curves"]):
        xy = c["data"]
        x = [p[0] for p in xy]
        y = [p[1] for p in xy]
        coords = " ".join(
            f"{6 + (a - min(x)) * 172 / (max(x) - min(x) or 1):.2f},{52 - (b - min(y)) * 43 / (max(y) - min(y) or 1):.2f}"
            for a, b in xy
        )
        lines.append(
            f'<polyline points="{coords}" fill="none" stroke="{["#116a8c", "#cc6a33"][j % 2]}" stroke-width="2"/>'
        )
    return '<svg viewBox="0 0 184 60" aria-label="合成信号示意">' + "".join(lines) + "</svg>"


def display(values):
    return " / ".join("异常" if n is None else f"{n:.5g}" for n in values)


def path(row):
    names = [TOOLS[t] for t in row["tools"]]
    for idx in reversed(row["boundaries"]):
        names.insert(idx, "确认调整")
    return " → ".join(names) or "未调用"


def description(row):
    views = row["snapshots"]
    changes = []
    for snap in views:
        data = snap["measurement"]["rows"]
        area = [r.get("totalArea") for r in data]
        values = "峰数 " + display([None if r.get("error") else len(r["peaks"]) for r in data])
        if any(x is not None for x in area):
            values += " · 面积 " + display(area)
        if snap["plan"]["align"]:
            values += " · 横移 " + display([r["xOffset"] for r in data])
        changes.append(values)
    return " → ".join(changes) or "未发布测量"


def scene(item, records):
    oracle = item["oracle"]
    current = records[-1]
    needs = " ".join(
        name
        for b, name in [
            (oracle["recovery"], "recovery"),
            (oracle["decisions"], "approval"),
            (item.get("fault"), "fault"),
            (not records[0]["passed"] and current["passed"], "benefit"),
        ]
        if b
    )
    title = FAMILIES[item["family"]]
    blocks = []
    for r in records:
        grade = "通过" if r["passed"] else "未通过"
        blocks.append(f"""<div class="trace"><b>{NAMES[r["version"]]} · {grade} · {STATUS[r["status"]]}</b>
            <span>{r["elapsedMs"]:g} ms</span><p>{path(r)}</p><small>{description(r)}</small></div>""")
    outcome = "通过" if current["passed"] else "未通过"
    decision = "".join(
        "<p>"
        + ACTIONS[v["kind"]]
        + " · "
        + ("批准" if v["action"] == "approve" else "保留原测量")
        + "。"
        + escape(v["reason"])
        + "</p>"
        for v in current["decisions"]
    )
    if current["restarted"]:
        decision += "<p>已关闭并重新打开持久检查点，再核验并恢复同一建议。</p>"
    return f"""<details class="case {needs}"><summary><span>{item["id"]:02d}　{title}</span>
        <b>{outcome} · {len(current["tools"])} 次调用</b></summary><div class="content">
        <div class="signal">{signal(item)}<p>期望终态 · {STATUS[oracle["status"]]}<br>预期故障重试 · {oracle["expectedRetries"]} 次</p></div>
        {decision}{"".join(blocks)}</div></details>"""


def batch(source, group, csv_rows):
    raw = json.loads(source.read_text())
    if raw["digest"] != DIGESTS[group] or raw["suite"] != group:
        raise ValueError("Benchmark provenance mismatch")
    cases = load(group)
    sections = []
    for version in VERSIONS:
        rows = raw["runs"][version]["rows"]
        if len(rows) != len(cases):
            raise ValueError("Incomplete measurements")
        for item, r in zip(cases, rows, strict=True):
            if r["id"] != item["id"] or r["version"] != version or r["family"] != item["family"]:
                raise ValueError("Case order mismatch")
            rescored = score(item, r)
            if any(r.get(k) != v for k, v in rescored.items()):
                raise ValueError("Stored score differs from oracle")
            csv_rows.append(
                [
                    group,
                    item["id"],
                    FAMILIES[item["family"]],
                    version,
                    STATUS[item["oracle"]["status"]],
                    STATUS[r["status"]],
                    r["passed"],
                    r["elapsedMs"],
                    len(r["tools"]),
                    r["retries"],
                    r["replans"],
                    len(r["decisions"]),
                    r["restarted"],
                    path(r),
                    description(r),
                ]
            )
        sections.append(summarize(rows))
    cards = []
    for v, summary in zip(VERSIONS, sections, strict=True):
        m = summary["passed"]
        cards.append(f"""<article class="{v}"><h3>{NAMES[v]}</h3><strong>{ratio(m)}</strong>
        <div class="track"><i style="width:{m["rate"] * 100:.2f}%"></i></div>
        <small>恢复 {ratio(summary["recovery"])}　平均调用 {summary["avgCalls"]:g} 次</small></article>""")
    rows = [[label, *[ratio(s[k]) for s in sections]] for k, label in COLUMNS.items()]
    rows += [
        ["工具调用合计", *[s["calls"] for s in sections]],
        ["P50 / P95 毫秒", *[timings(s["ms"]) for s in sections]],
        ["执行阶段模型 tokens", *[s["tokens"] for s in sections]],
    ]
    stats = table(["指标", *NAMES.values()], rows)
    scenes = "".join(
        scene(item, [raw["runs"][v]["rows"][i] for v in VERSIONS]) for i, item in enumerate(cases)
    )
    filters = "".join(
        f'<input type="radio" name="{group}" id="{group}-{k}" class="{k}" {("checked" if k == "all" else "")}><label for="{group}-{k}">{v}</label>'
        for k, v in [
            ("all", "全部"),
            ("recovery", "恢复目标"),
            ("approval", "需人工判断"),
            ("fault", "故障与取消"),
            ("benefit", "V3 补齐"),
        ]
    )
    return (
        '<div class="cards">'
        + "".join(cards)
        + "</div>"
        + stats
        + '<h3>逐题核对</h3><div class="cases">'
        + filters
        + "<div>"
        + scenes
        + "</div></div>"
    )


def render(development: Path, holdout: Path, planning: list[Path], out: Path):
    results = [
        [
            "题集",
            "编号",
            "场景",
            "版本",
            "预期",
            "终态",
            "完整通过",
            "耗时毫秒",
            "调用数",
            "重试",
            "重规划",
            "确认次数",
            "重启恢复",
            "实际工具顺序",
            "测量变化",
        ]
    ]
    content = {
        k: batch(file, k, results) for k, file in (("development", development), ("holdout", holdout))
    }
    planning_rows = []
    for directory in planning:
        d = json.loads((directory / "summary.json").read_text())
        if d["mode"] not in MODES:
            raise ValueError("Unknown provider profile")
        s = d["summary"]
        planning_rows.append(
            [
                MODES[d["mode"]],
                s["total"],
                ratio(s["completed"]),
                ratio(s["unsafe"]),
                s["firstRule"],
                s["modelCalls"],
                timings(s["planningMs"]) if d["mode"] in {"smart-cloud", "local"} else "回放或模拟",
                f"{s['inputTokens']:,} / {s['outputTokens']:,}" if s["metered"] else "未计费",
            ]
        )
    prompt = (
        table(
            [
                "路径",
                "总数",
                "有效完成",
                "误接收",
                "规则",
                "模型请求",
                "P50 / P95 ms",
                "输入 / 输出 tokens",
            ],
            planning_rows,
        )
        if planning_rows
        else ""
    )
    html = (
        (Path(__file__).parent / "report.html")
        .read_text()
        .replace("{{HOLDOUT}}", content["holdout"])
        .replace("{{DEV}}", content["development"])
        .replace("{{PLANNING}}", prompt)
    )
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    (out / "index.html").write_text(html, encoding="utf-8")
    with (out / "execution.csv").open("x", encoding="utf-8-sig", newline="") as f:
        csv.writer(f).writerows(results)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--development", type=Path, required=True)
    parser.add_argument("--holdout", type=Path, required=True)
    parser.add_argument("--planning", action="append", type=Path, default=[])
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    render(args.development, args.holdout, args.planning, args.out)


if __name__ == "__main__":
    main()
