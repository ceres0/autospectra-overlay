"""Recheck frozen traces and write an offline, interactive policy comparison."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import tempfile
from html import escape
from pathlib import Path

from app.decisions import LABELS, TOOLS, Choice, Judgement
from app.feedback_model import PROMPT

from .feedback import PROFILES, assess, branches, policy_fingerprint, steps, summary
from .loops import DIGESTS, execute, load

PROFILES_ZH = {
    "v3": "V3 确定性",
    "cloud": "Flash · 分支",
    "local": "Qwen2.5 · 分支",
    "cloud-step": "Flash · 逐步",
    "local-step": "Qwen2.5 · 逐步",
}
CAPTIONS = {"feedback": "新增配对组", "development": "开发组", "holdout": "原保留组（回归）"}
LABEL = {
    "weak_or_trend": "弱峰或单调信号",
    "shoulder_or_baseline": "视口截断与完整边界",
    "read_fault_class": "读取故障类型",
    "salvage_rows": "部分可用或全部无效",
    "alignment_evidence": "互相关能否改善位移",
    "partial_read_retry": "部分无效叠加积分故障",
    "scope_and_threshold": "范围与阈值组合",
    "retry_followup": "重试后的新观测",
}
STATUS = {"succeeded": "成功", "review": "复核", "failed": "停止", "cancelled": "取消"}


def profile_label(run):
    key = run["profile"]
    if key == "v3":
        return PROFILES_ZH[key]
    return run["model"] + (" · 逐步" if key.endswith("-step") else " · 分支")


def ensure(ok, what):
    if not ok:
        raise ValueError(what)


def replay(item, record, folder, limits):
    """Repeat numerical operations with the captured classifications only. Never query a provider."""
    answers = iter(record["choices"])

    def answer(ticket):
        choice = Judgement.model_validate(next(answers))
        ensure(ticket.feedback == choice.feedback, "Observation drifted")
        values = choice.model_dump(exclude={"feedback", "accepted", "applied", "decisionId"})
        return Choice(decisionId=ticket.id, **values)

    rerun = execute(
        item,
        "v3",
        folder,
        policy=record["policy"],
        cadence=record["cadence"],
        advisor=answer,
        decision_limits=limits,
    )
    for key in (
        "status",
        "tools",
        "snapshots",
        "retries",
        "replans",
        "restarted",
        "decisions",
        "faults",
        "observations",
    ):
        ensure(record[key] == rerun[key], f"Replay mismatch in {key}")
    ensure(len(record["choices"]) == len(rerun["choices"]), "Missing choice")
    for a, b in zip(record["choices"], rerun["choices"], strict=True):
        ensure(a["accepted"] == b["accepted"] and a["action"] == b["action"], "Decision changed")
    return rerun["message"]


def verify_run(path: Path, *, recheck=True):
    meta = json.loads((path / "summary.json").read_text())
    if meta.get("dry"):
        raise ValueError("Preflight is not a measurement")
    suite = meta["suite"]
    profile = meta["profile"]
    if "protocol" in meta:
        ensure(meta["protocol"] == policy_fingerprint(), "Different model instruction or action labels")
    ensure(meta.get("source") != "simulation", "Do not present a simulated provider as a real measurement")
    policy, cadence = PROFILES[profile]
    limits = tuple(meta.get("decisionLimits", [10, 10_000]))
    ensure(limits == (10, 10_000), "Compare only identical standard budgets")
    items = load(suite)
    targets = branches(suite, items)
    records = [json.loads(x) for x in (path / "rows.ndjson").read_text().splitlines()]
    ensure(len(records) == len(items), "Incomplete batch")
    rows = []
    journal = path / "attempts.ndjson"
    attempts = [json.loads(line) for line in journal.read_text().splitlines()] if journal.exists() else []
    cursor = 0
    with tempfile.TemporaryDirectory() as temp:
        for item, obs, target in zip(items, records, targets, strict=True):
            ensure(item["id"] == obs["id"] and obs["family"] == item["family"], "Case order changed")
            ensure(obs["policy"] == policy and obs["cadence"] == cadence, "Policy mismatch")
            if cadence == "step":
                expected = steps(item, execute(item, "v3", Path(temp)))
            else:
                expected = target
            if recheck:
                obs["message"] = replay(item, obs, Path(temp), limits)
            scored = assess(item, obs, expected)
            ensure(scored["passed"] == obs["passed"] and scored["target"] == obs["target"], "Changed label")
            ensure(scored["modelCalls"] == sum(c["requested"] for c in obs["choices"]), "Call count")
            ensure(
                scored["tokens"]
                == sum(
                    c["usage"]["input"] + c["usage"]["output"] for c in obs["choices"] if c.get("usage")
                ),
                "Token count",
            )
            ensure(math.isfinite(scored["elapsedMs"]) and scored["elapsedMs"] >= 0, "Invalid timing")
            # Decision IDs are per invocation; they are not part of the evidence.
            for c in scored["choices"]:
                ensure(cursor < len(attempts), "Missing request reservation")
                receipt = attempts[cursor]
                cursor += 1
                ensure(
                    receipt["ordinal"] == cursor
                    and receipt["case"] == item["id"]
                    and receipt["category"] == c["feedback"],
                    "Inconsistent request history",
                )
                if "messageDigest" in receipt:
                    message = Judgement.model_validate(c).feedback.message()
                    ensure(
                        receipt["messageDigest"] == hashlib.sha256(message.encode()).hexdigest(),
                        "Different feedback message",
                    )
                c["decisionId"] = "redacted-turn-id"
            rows.append(scored)
    ensure(cursor == len(attempts), "The request journal has unfinished entries")
    s = summary(rows)
    for key, value in meta["summary"].items():
        ensure(s.get(key) == value, f"Stored metric changed: {key}")
    return {
        "suite": suite,
        "profile": profile,
        "digest": DIGESTS[suite],
        "summary": s,
        "rows": rows,
        "model": meta["name"],
        "source": meta.get("source", "recorded" if profile != "v3" else "deterministic"),
        "decisionLimits": limits,
    }


def fmt(n):
    return f"{n:,.0f}" if n is not None else "—"


def ratio(a, b):
    return f"{a}/{b}" if b else "—"


def score(m):
    return ratio(m["n"], m["total"])


def row(values, cls=""):
    return '<tr class="' + cls + '">' + "".join("<td>" + escape(str(v)) + "</td>" for v in values) + "</tr>"


def table(columns, body):
    return (
        '<div class="scroll"><table><thead><tr>'
        + "".join("<th>" + escape(k) + "</th>" for k in columns)
        + "</tr></thead><tbody>"
        + body
        + "</tbody></table></div>"
    )


def summary_rows(runs):
    lines = ""
    other = ""
    for cur in runs:
        s = cur["summary"]
        name = cur["profile"]
        pair = "—"
        if cur["suite"] == "feedback":
            pair = ratio(
                sum(
                    a["passed"] and b["passed"]
                    for a, b in zip(cur["rows"][::2], cur["rows"][1::2], strict=True)
                ),
                8,
            )
        lines += row(
            [
                profile_label(cur),
                score(s["passed"]),
                score(s["workflow"]),
                score(s["recovery"]),
                pair,
                s["blocked"],
                s["modelCalls"],
                fmt(s["tokens"]),
                fmt(s["ms"]["p50"]) + " / " + fmt(s["ms"]["p95"]),
            ],
            "primary" if name == "v3" else "",
        )
        other += row(
            [
                profile_label(cur),
                score(s["onTargetCases"]),
                score(s["matchedCalls"]),
                ratio(s["decisionsCorrect"], s["decisionsExpected"]),
                s["skipped"],
                s["budgetStops"],
                score(s["unsafe"]),
                s["calls"],
                s["human"]["n"],
            ]
        )
    return table(
        ["执行策略", "严格通过", "原标准", "恢复", "成对", "拦截", "模型请求", "Tokens", "P50 / P95 ms"],
        lines,
    ) + (
        "<details><summary>决策覆盖、工具调用与安全停止</summary>"
        + table(
            [
                "执行策略",
                "决策题通过",
                "实发选对",
                "预期动作命中",
                "未走到",
                "预算停止",
                "误报成功",
                "工具调用",
                "需人工决定",
            ],
            other,
        )
        + "<p>严格通过要求工作流通过且模型提议完全符合参考路径。预期动作命中包含提前停止后未到达的动作。无模型参与的题不会被计为模型选择正确。</p></details>"
    )


def tool_summary(r):
    final = r["snapshots"][-1] if r["snapshots"] else None
    if not final:
        return "没有发布完整测量"
    rows = final["measurement"]["rows"]

    def desc(x):
        if x["error"]:
            return "异常"
        result = f"{len(x['peaks'])} 峰"
        if x.get("totalArea") is not None:
            result += f"，面积 {x['totalArea']:.6g}"
        if final["plan"]["align"]:
            result += f"，横移 {x['xOffset']:.6g}"
        return result

    return " / ".join(map(desc, rows))


def render_scene(runs, i):
    initial = runs[0]["rows"][i]
    family = escape(LABEL.get(initial["family"], initial["family"]))
    examples = ""
    for group in runs:
        record = group["rows"][i]
        parts = ""
        for j, raw in enumerate(record["choices"]):
            c = Judgement.model_validate(raw)
            expected = record["target"][j] if j < len(record["target"]) else None
            expected_name = LABELS.get(expected, "无需继续")
            mark = "ok" if c.action == expected and c.accepted else "bad"
            actual = LABELS.get(c.action, "没有合法动作")
            meter = f"{c.usage.input + c.usage.output} tokens" if c.usage else "用量未知"
            parts += f"""<details class="decision"><summary><span class="{mark}">{j + 1}. {actual}</span> · {"放行" if c.accepted else "阻止"} · {c.durationMs} ms</summary>
            <div><pre>{escape(c.feedback.message())}</pre><p>参考动作 · {expected_name}<br>本机检查 · {escape(c.applied)}<br>{meter}</p></div></details>"""
        if not parts:
            parts = "<small>执行阶段未调用模型</small>"
        missing = len(record["target"]) - len(record["choices"])
        if missing > 0:
            parts += f'<p class="bad">未走到 {missing} 个预期动作</p>'
        toolpath = " → ".join(TOOLS[name] for name in record["tools"])
        grade = "ok" if record["passed"] else "bad"
        examples += f"""<div class="sequence"><h4>{escape(profile_label(group))} <span class="{grade}">{"通过" if record["passed"] else "未通过"}</span></h4>
            <small>{STATUS[record["status"]]} · {fmt(record["elapsedMs"])} ms · {record["modelCalls"]} 次模型请求</small>
            <p>{toolpath}</p><p>{escape(tool_summary(record))}</p>{parts}
            <small>{escape(record.get("message", ""))}</small></div>"""
    return f'<details class="scene"><summary>{i + 1:02d}　{family}</summary><section class="scenes">{examples}</section></details>'


def build_view(suite, runs):
    body = summary_rows(runs)
    main = [r for r in runs if not r["profile"].endswith("-step")]
    alternate = [r for r in runs if r["profile"].endswith("-step")]

    def cases(subset):
        return "".join(render_scene(subset, i) for i in range(len(subset[0]["rows"])))

    body += "<h3>查看每题的反馈与操作</h3><p>展开一项操作，可以查看模型收到的分类状态和本机判定。</p>"
    if alternate and main:
        body += f"""<input class="switch" id="{suite}-steps" type="checkbox"><label for="{suite}-steps">只查看逐步选择</label>
        <div class="by-branch">{cases(main)}</div><div class="by-step">{cases(alternate)}</div>"""
    else:
        body += cases(main or alternate)
    return body


def report(paths: list[Path], out: Path, *, recheck=True):
    groups = {}
    for path in paths:
        data = verify_run(path, recheck=recheck)
        key = data["suite"]
        runs = groups.setdefault(key, [])
        ensure(all(r["profile"] != data["profile"] for r in runs), "Duplicate profile")
        runs.append(data)
    ensure(bool(groups), "No runs selected")
    html = (Path(__file__).parent / "feedback_report.html").read_text()
    group_views = ""
    tabs = ""
    first = True
    for suite, title in CAPTIONS.items():
        if suite not in groups:
            continue
        current = groups[suite]
        current.sort(key=lambda r: list(PROFILES_ZH).index(r["profile"]))
        tabs += f'<input type="radio" name="suite" id="show-{suite}" {"checked" if first else ""}><label for="show-{suite}">{title}</label>'
        first = False
        group_views += f'<section id="{suite}" class="page"><h2>{title} · {len(current[0]["rows"])} 题</h2>{build_view(suite, current)}</section>'
    html = html.replace("{{TABS}}", tabs).replace("{{GROUPS}}", group_views)
    out.mkdir(parents=True, exist_ok=False, mode=0o700)
    (out / "index.html").write_text(html)
    records = {
        "prompt": PROMPT,
        "actions": LABELS,
        "protocol": policy_fingerprint(),
        "rechecked": recheck,
        "panels": groups,
    }
    (out / "results.json").write_text(json.dumps(records, ensure_ascii=False, indent=2, allow_nan=False))
    with (
        (out / "tasks.csv").open("x", encoding="utf-8-sig", newline="") as first_file,
        (out / "actions.csv").open("x", encoding="utf-8-sig", newline="") as second_file,
    ):
        tasks, actions = csv.writer(first_file), csv.writer(second_file)
        tasks.writerow(
            [
                "题集",
                "策略",
                "题号",
                "场景族",
                "严格通过",
                "原规则通过",
                "终态",
                "执行毫秒",
                "模型调用",
                "模型 tokens",
                "本机拦截",
                "人工确认",
                "重试",
                "重规划",
                "工具序列",
                "测量结果",
                "结束说明",
            ]
        )
        actions.writerow(
            [
                "题集",
                "策略",
                "题号",
                "决策序号",
                "观测类别",
                "参考动作",
                "真实选择",
                "校验放行",
                "耗时毫秒",
                "输入 tokens",
                "输出 tokens",
                "错误",
                "判定",
            ]
        )
        for suite, panel in groups.items():
            for batch in panel:
                for r in batch["rows"]:
                    key = [suite, batch["profile"], r["id"]]
                    tasks.writerow(
                        [
                            *key,
                            r["family"],
                            r["passed"],
                            r["workflowPassed"],
                            r["status"],
                            r["elapsedMs"],
                            r["modelCalls"],
                            r["tokens"],
                            r["blockedCount"],
                            len(r["decisions"]),
                            r["retries"],
                            r["replans"],
                            " → ".join(r["tools"]),
                            tool_summary(r),
                            r.get("message", ""),
                        ]
                    )
                    for i in range(max(len(r["target"]), len(r["choices"]))):
                        expected = r["target"][i] if i < len(r["target"]) else ""
                        if i >= len(r["choices"]):
                            actions.writerow(
                                [*key, i + 1, "", expected, "未到达", "", "", "", "", "", "提前停止"]
                            )
                            continue
                        c = Judgement.model_validate(r["choices"][i])
                        actions.writerow(
                            [
                                *key,
                                i + 1,
                                c.feedback.message().replace("\n", " / "),
                                expected,
                                c.action,
                                c.accepted,
                                c.durationMs,
                                c.usage.input if c.usage else "",
                                c.usage.output if c.usage else "",
                                c.problem,
                                c.applied,
                            ]
                        )
    return groups


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--run", action="append", required=True, type=Path)
    p.add_argument("--out", required=True, type=Path)
    args = p.parse_args()
    groups = report(args.run, args.out)
    print("Verified", sum(map(len, groups.values())), "batches")


if __name__ == "__main__":
    main()
