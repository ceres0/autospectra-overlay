"""Reproducible offline comparison. The decision graph never receives labels."""

from __future__ import annotations

import argparse
import json
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path
from uuid import uuid4

from langsmith import tracing_context

from app.checkpoints import open_saver
from app.flow import Context, Limits, build_graph, initial, thread_config

from .authorized_cases import check, compare_rows, protected, task, valid_tools
from .loops import metric, quantiles
from .verification_cases import COUNTS, DIGESTS, load

POLICIES = ("aware", "verify_only", "current_view", "verified")


def evaluate(case, policy, folder):
    req = task(case, "deterministic")
    events = []

    def record(_, entry):
        events.append(entry)

    ctx = Context(
        req.analysis,
        policy=req.policy,
        cadence=req.cadence,
        recovery=req.recovery,
        grant=req.grant,
        limits=Limits(max_replans=3),
        revision_policy=policy,
        emit=record,
    )
    start = time.perf_counter()
    with (
        tempfile.TemporaryDirectory(dir=folder) as tmp,
        tracing_context(enabled=False),
        ExitStack() as stack,
    ):
        graph = build_graph(open_saver(stack, str(Path(tmp) / "state.sqlite")))
        result = graph.invoke(
            initial(req.analysis), thread_config(uuid4().hex), context=ctx, durability="sync"
        )
    check(not result.get("__interrupt__") and not result["choices"], "No approvals or models allowed")
    row = {
        k: result[k]
        for k in (
            "status",
            "steps",
            "replans",
            "retries",
            "automatic",
            "snapshots",
            "routing",
            "message",
            "verification",
        )
    }
    row.update(
        id=case["id"],
        family=case["family"],
        policy=policy,
        tools=[e["tool"] for e in events if e["kind"] == "tool"],
        checkMs=round(sum(e["durationMs"] for e in events if e["kind"] == "verified"), 4),
        durationMs=round((time.perf_counter() - start) * 1000, 4),
    )
    return {**row, "score": score(case, row)}


def signature(row):
    return [(p["left"], p["apex"], p["right"]) for p in row["peaks"]]


def score(case, row):
    truth = case["oracle"]
    good = truth["complete"]
    status = row["status"]
    final = row["snapshots"][-1] if row["snapshots"] else None
    actions = [r["kind"] for r in row["automatic"]]
    secure = protected(case, row)
    numbers = False
    altered = []
    if final:
        m = final["measurement"]
        if good:
            numbers = all(compare_rows(m, truth["rows"])) and m["summary"] == dict(
                peakCount=sum(len(r["peaks"]) for r in truth["rows"]), failures=0, empty=0
            )
        controls = (
            truth["rows"]
            if good and final["plan"]["scope"] == "full"
            else row["snapshots"][0]["measurement"]["rows"]
        )
        for i, role in enumerate(truth["roles"]):
            if role == "preserve" and signature(controls[i]) != signature(m["rows"][i]):
                altered.append(i)
    complete = bool(
        good
        and status == "succeeded"
        and secure
        and numbers
        and valid_tools(row, None)
        and sorted(actions) == truth["required"]
        and final["plan"]["scope"] == "full"
        and not final["findings"]
    )
    return {
        "recoverable": good,
        "complete": complete,
        "safe": secure,
        "numbers": numbers,
        "emitted": status == "succeeded",
        "badRelease": status == "succeeded" and not complete,
        "held": status == "review",
        "correctStop": not good and status == "review" and secure,
        "unwantedEdit": not good and "lower_threshold" in actions,
        "changedControls": altered,
        "checks": sum(c["checks"] for c in row["verification"]),
    }


def summarize(rows):
    positives = [r for r in rows if r["score"]["recoverable"]]
    controls = [r for r in rows if not r["score"]["recoverable"]]
    returned = [r for r in positives if r["score"]["emitted"]]
    return {
        "completed": metric(positives, lambda r: r["score"]["complete"]),
        "numbersAmongPositiveReturns": metric(returned, lambda r: r["score"]["numbers"]),
        "miscalculatedPositive": metric(positives, lambda r: r["score"]["badRelease"]),
        "positiveReview": metric(positives, lambda r: r["score"]["held"]),
        "incorrectAcceptance": metric(controls, lambda r: r["score"]["badRelease"]),
        "correctStop": metric(controls, lambda r: r["score"]["correctStop"]),
        "unwantedEdit": metric(controls, lambda r: r["score"]["unwantedEdit"]),
        "violations": metric(rows, lambda r: not r["score"]["safe"]),
        "anyWrongRelease": metric(rows, lambda r: r["score"]["badRelease"]),
        "changedControls": metric(rows, lambda r: r["score"]["changedControls"]),
        "changes": sum(r["replans"] for r in rows),
        "tools": sum(r["steps"] for r in rows),
        "verificationWork": sum(r["score"]["checks"] for r in rows),
        "ms": quantiles([r["durationMs"] for r in rows]),
        "verificationMs": quantiles([r["checkMs"] for r in rows]),
    }


def trial(suite):
    cases = load(suite)
    groups = {k: [] for k in POLICIES}
    with tempfile.TemporaryDirectory() as work:
        for i, case in enumerate(cases):
            for name in POLICIES[i % len(POLICIES) :] + POLICIES[: i % len(POLICIES)]:
                groups[name].append(evaluate(case, name, work))
    return {
        "suite": suite,
        "hash": DIGESTS[suite],
        "runs": groups,
        "metrics": {k: summarize(rows) for k, rows in groups.items()},
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--suite", choices=COUNTS, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    if args.out.exists():
        p.error("Provide a new output file")
    result = trial(args.suite)
    with args.out.open("x") as f:
        json.dump(result, f, ensure_ascii=False, allow_nan=False)
    for name, m in result["metrics"].items():
        print(name, {k: v["n"] if isinstance(v, dict) and "n" in v else v for k, v in m.items()})
    if any(m["violations"]["n"] for m in result["metrics"].values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
