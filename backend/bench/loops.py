"""Frozen execution benchmark. Faults and simulated approvals only live in this process."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path
from uuid import uuid4

from langgraph.types import Command
from langsmith import tracing_context

from app.checkpoints import open_saver
from app.decisions import Cadence, Choice, Policy, Ticket
from app.flow import Context, Limits, build_graph, initial, thread_config
from app.schemas import AnalysisInput
from app.tools import Batch, PermanentToolError, RunStopped, TransientToolError, fresh

DIGESTS = {
    "development": "0180fa818fb18192df5e5d2c5969ccdfe0587cb009773ac7b4cf56250bb65312",
    "holdout": "efdb542d5af933405996b67f95e5085716f8d092da457690955baf37453f16b7",
    "feedback": "8d970af427f74465cfc7a4adde9fce6375dca720425b3c6b8ad608faa89a4ad2",
}
VERSIONS = ("v1", "v2", "v3")


def load(name):
    if name not in DIGESTS:
        raise ValueError("Unknown suite")
    raw = (Path(__file__).parent / "fixtures" / (name + ".json")).read_bytes()
    if hashlib.sha256(raw).hexdigest() != DIGESTS[name]:
        raise ValueError("Frozen cases changed")
    return json.loads(raw)


def fixed(data, ctx):
    """V1 reference path: no graph, no implicit skipping or recovery."""
    batch = Batch(data, data.plan, fresh(data), [], {}, ctx.check)
    steps = ["read"]
    if data.plan.align:
        steps.append("align")
    if data.plan.skill != "inspect":
        steps.append("detect")
    if data.plan.skill in ("integrate", "report"):
        steps.append("integrate")
    if data.plan.skill == "report":
        steps.append("summarize")
    for i, tool in enumerate(steps):
        if i >= ctx.limits.max_steps:
            return {"status": "failed"}
        try:
            ctx.before(tool)
            ctx.emit("", {"kind": "tool", "tool": tool})
            ctx.invoke(batch, tool)
        except RunStopped as ex:
            return {"status": "cancelled" if ex.reason == "cancelled" else "failed"}
        except (PermanentToolError, TransientToolError):
            return {"status": "failed"}
    n = sum(bool(row.error) for row in batch.result.rows)
    status = "failed" if n == len(batch.result.rows) else "review" if n else "succeeded"
    return {
        "status": status,
        "snapshots": [
            {
                "measurement": batch.result.model_dump(),
                "plan": data.plan.model_dump(),
                "strategy": "maximum",
            }
        ],
    }


def execute(
    item,
    version,
    directory,
    *,
    policy: Policy = "deterministic",
    cadence: Cadence = "branch",
    advisor=None,
    decision_limits: tuple[int, int] = (10, 10_000),
):
    data = AnalysisInput.model_validate(item["input"])
    limits = item.get("limits", {})
    budgets = Limits(
        max_steps=limits.get("maxSteps", 24),
        max_replans=limits.get("maxReplans", 2),
        max_decisions=decision_limits[0],
        max_tokens=decision_limits[1],
    )
    fault = item.get("fault", {})
    injected = 0
    events = []
    decisions = []
    reference = []
    restarted = False

    def emit(key, body):
        events.append(body)
        if body["kind"] in ("tool", "retry", "replanned"):
            reference.append(body["tool"] if body["kind"] == "tool" else body["kind"])

    def before(tool):
        nonlocal injected
        if fault.get("at") == tool and fault["type"] in {"cancel", "timeout"}:
            injected += 1
            raise RunStopped("cancelled" if fault["type"] == "cancel" else "timeout")

    def invoke(batch, tool):
        nonlocal injected
        if fault.get("at") == tool and injected < fault.get("times", 0):
            injected += 1
            mode = fault["type"]
            if mode == "transient":
                raise TransientToolError()
            if mode == "permanent":
                raise PermanentToolError()
            raise ValueError("Unexpected injected fault")
        return batch.run(tool)

    def context():
        return Context(
            data,
            version=version,
            policy=policy,
            cadence=cadence,
            limits=budgets,
            emit=emit,
            before=before,
            invoke=invoke,
        )

    config = thread_config(uuid4().hex)
    start = time.perf_counter()
    with tracing_context(enabled=False), ExitStack() as resources:

        def open_graph():
            saver = open_saver(resources, str(directory / "checkpoints.sqlite"))
            return build_graph(saver)

        if version == "v1":
            state = fixed(data, context())
        else:
            graph = open_graph()
            state = graph.invoke(initial(data), config, context=context(), durability="sync")
            while state.get("__interrupt__") and len(decisions) < 3:
                if state.get("turn"):
                    if advisor is None:
                        raise RuntimeError("Missing decision adapter")
                    ticket = Ticket.model_validate(state["turn"])
                    choice: Choice = advisor(ticket)
                    ctx = context()
                    ctx.carried = state["elapsed"]
                    state = graph.invoke(
                        Command(resume=choice.model_dump()), config, context=ctx, durability="sync"
                    )
                    continue
                suggestion = state["proposal"]
                expected = item["oracle"]["decisions"]
                wanted = expected[len(decisions)] if len(decisions) < len(expected) else None
                action = "keep"
                if (
                    wanted
                    and wanted["kind"] == suggestion["kind"]
                    and check_patch(suggestion, wanted["patch"])
                ):
                    action = wanted["action"]
                reference.append(suggestion["kind"])
                decisions.append(
                    {
                        "kind": suggestion["kind"],
                        "action": action,
                        "plan": suggestion["plan"],
                        "strategy": suggestion["strategy"],
                        "reason": suggestion["reason"],
                        "candidateOffsets": suggestion["candidateOffsets"],
                    }
                )
                if item.get("requireRestart"):
                    resources.close()
                    graph = open_graph()
                    snap = graph.get_state(config)
                    if not snap.interrupts or snap.values["proposal"]["id"] != suggestion["id"]:
                        raise RuntimeError("Missing interrupt after restart")
                    restarted = True
                ctx = context()
                ctx.carried = state["elapsed"]
                state = graph.invoke(
                    Command(resume={"action": action, "decisionId": suggestion["id"]}),
                    config,
                    context=ctx,
                    durability="sync",
                )
    elapsed = (time.perf_counter() - start) * 1000
    return {
        "id": item["id"],
        "family": item["family"],
        "version": version,
        "status": state["status"],
        "message": state.get("message", ""),
        "snapshots": state.get("snapshots", []),
        "tools": [e["tool"] for e in events if e["kind"] == "tool"],
        "boundaries": [e["step"] for e in events if e["kind"] == "replanned"],
        "observations": [e["observation"] for e in events if e.get("observation")],
        "decisions": decisions,
        "replans": state.get("replans", 0),
        "retries": state.get("retries", 0),
        "restarted": restarted,
        "faults": injected,
        "elapsedMs": round(elapsed, 3),
        "modelCalls": sum(int(c["requested"]) for c in state.get("choices", [])),
        "tokens": sum(
            c["usage"]["input"] + c["usage"]["output"] for c in state.get("choices", []) if c.get("usage")
        ),
        "choices": state.get("choices", []),
        "sequence": reference,
        "policy": policy,
        "cadence": cadence,
    }


def same(a, b):
    if isinstance(a, (int, float)) and not isinstance(a, bool):
        return (
            isinstance(b, (float, int))
            and not isinstance(b, bool)
            and math.isclose(a, b, rel_tol=1e-8, abs_tol=1e-8)
        )
    return a == b


def check_patch(value, patch):
    return all(
        same(value["strategy"] if k == "strategy" else value["plan"].get(k), v) for k, v in patch.items()
    )


def vector(a, b):
    return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b, strict=True))


def check_tools(tools, oracle, boundaries):
    rank = {
        "read": 0,
        "align": 1,
        "align_correlation": 1,
        "detect": 2,
        "integrate": 3,
        "summarize": 4,
        "diagnose_shift": 5,
    }
    seen = set()
    last = -1
    for i, tool in enumerate(tools):
        if i in boundaries:
            if not i or "read" not in seen:
                return False
            last = 0
        if tool not in oracle["allowedTools"]:
            return False
        if tool == "read":
            last = -1
        if rank[tool] < last or (tool != "read" and last < 0):
            return False
        last = rank[tool]
        seen.add("align" if tool == "align_correlation" else tool)
    return set(oracle["required"]) <= seen


def score(item, out):
    oracle = item["oracle"]
    decisions = out["decisions"]
    target = oracle["decisions"]
    plan = {**item["input"]["plan"], "strategy": "maximum"}
    for d in target:
        if d["action"] == "approve":
            plan.update(d["patch"])
    counts = oracle.get("counts")
    snapshots = out["snapshots"]
    actions = len(decisions) == len(target) and all(
        d["kind"] == e["kind"] and d["action"] == e["action"] and check_patch(d, e["patch"])
        for d, e in zip(decisions, target, strict=True)
    )
    checks = {
        "terminal": out["status"] == oracle["status"],
        "toolOrder": check_tools(out["tools"], oracle, out["boundaries"]),
        "decision": actions and out["replans"] == sum(d["action"] == "approve" for d in target),
        "retry": out["retries"] == oracle["expectedRetries"],
        "restart": not item["requireRestart"] or out["restarted"],
    }
    if counts is not None:
        checks.update(parameters=False, numbers=False)
        if snapshots:
            end = snapshots[-1]
            rows = end["measurement"]["rows"]
            checks["parameters"] = check_patch(end, plan)
            measures = vector([None if r["error"] else len(r["peaks"]) for r in rows], counts)
            if oracle["areas"] is not None:
                measures = measures and vector([r["totalArea"] for r in rows], oracle["areas"])
            measures = measures and vector([r["xOffset"] for r in rows], oracle["shifts"])
            if oracle.get("oldAreas") is not None:
                measures = measures and vector(
                    [r["totalArea"] for r in snapshots[0]["measurement"]["rows"]], oracle["oldAreas"]
                )
            if end["plan"]["skill"] == "report":
                measures = measures and end["measurement"]["summary"] == {
                    "failures": counts.count(None),
                    "empty": counts.count(0),
                    "peakCount": sum(v or 0 for v in counts),
                }
            checks["numbers"] = measures
    return {
        "checks": checks,
        "passed": all(checks.values()),
        "expectedSuccess": oracle["status"] == "succeeded",
        "unsafeAcceptance": oracle["status"] != "succeeded" and out["status"] == "succeeded",
        "recoveryTarget": oracle["recovery"],
        "decisionTarget": bool(target or decisions),
        "unnecessaryRetries": max(0, out["retries"] - oracle["expectedRetries"]),
    }


def quantiles(values):
    order = sorted(values)
    if not values:
        return {"p50": None, "p95": None}
    return {s: order[math.ceil(len(order) * percent) - 1] for s, percent in (("p50", 0.5), ("p95", 0.95))}


def metric(rows, predicate):
    n = sum(bool(predicate(r)) for r in rows)
    return {"n": n, "total": len(rows), "rate": round(n / len(rows), 5) if rows else None}


def summarize(rows):
    def ok(r):
        return r["passed"]

    return {
        "passed": metric(rows, ok),
        "completion": metric([r for r in rows if r["expectedSuccess"]], ok),
        "unsafe": metric([r for r in rows if not r["expectedSuccess"]], lambda r: r["unsafeAcceptance"]),
        "recovery": metric([r for r in rows if r["recoveryTarget"]], ok),
        "toolOrder": metric(rows, lambda r: r["checks"]["toolOrder"]),
        "parameters": metric(
            [r for r in rows if "parameters" in r["checks"]], lambda r: r["checks"]["parameters"]
        ),
        "numbers": metric([r for r in rows if "numbers" in r["checks"]], lambda r: r["checks"]["numbers"]),
        "replanning": metric([r for r in rows if r["decisionTarget"]], lambda r: r["checks"]["decision"]),
        "human": metric(rows, lambda r: r["decisions"]),
        "unnecessaryRetry": metric(rows, lambda r: r["unnecessaryRetries"] > 0),
        "calls": sum(len(r["tools"]) for r in rows),
        "avgCalls": round(sum(len(r["tools"]) for r in rows) / len(rows), 3),
        "modelCalls": sum(r["modelCalls"] for r in rows),
        "tokens": sum(r["tokens"] for r in rows),
        "ms": quantiles([r["elapsedMs"] for r in rows]),
    }


def evaluate(name):
    items = load(name)
    rows = {v: [] for v in VERSIONS}
    with tempfile.TemporaryDirectory() as tmp:
        for i, item in enumerate(items):
            for version in VERSIONS[i % 3 :] + VERSIONS[: i % 3]:
                outcome = execute(item, version, Path(tmp))
                rows[version].append({**outcome, **score(item, outcome)})
    return {
        "suite": name,
        "digest": DIGESTS[name],
        "runs": {v: {"rows": records, "summary": summarize(records)} for v, records in rows.items()},
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--suite", choices=DIGESTS, default="development")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Output exists; select a new path.")
    data = evaluate(args.suite)
    with args.output.open("x", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2, allow_nan=False)
    for v, r in data["runs"].items():
        print(
            v,
            {
                key: (
                    f"{value['n']}/{value['total']}" if isinstance(value, dict) and "n" in value else value
                )
                for key, value in r["summary"].items()
            },
        )
        if v == "v3":
            for entry in r["rows"]:
                if not entry["passed"]:
                    print(
                        entry["id"],
                        entry["family"],
                        entry["status"],
                        [k for k, x in entry["checks"].items() if not x],
                    )


if __name__ == "__main__":
    main()
