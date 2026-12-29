"""Frozen tasks and independent scoring. Only validated task inputs enter the graph."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

from app.schemas import AnalysisInput, CreateTask
from app.tools import Batch, fresh

from .make_authorized import A, B, C

HASHES = {
    "interaction": "2486c47fae5755446c4231706d81ee1b5594f30f484047088b4ab02f5ba6d700",
    "mirror": "9ce744bc366d5e3b41df12185efc496ed140a515408776bcaa39b390e6ff3b82",
    "development": "ebfb1ad4364f337a468f0430860e52b7abe047c49065963629630f5b53ff9cd2",
    "transfer": "5e56d66be61e624df27141dfde46dc979e8b08a9ad8f8fb4d6dd5bd5fc44df63",
    "audit": "7776b6de924432e5baf7cb340e32baecbcec4148ff6efb856040f4a44c2738db",
}


def check(value, reason):
    if not value:
        raise ValueError(reason)


def load(suite):
    check(suite in HASHES, "Use an approved synthetic suite")
    data = (Path(__file__).parent / "fixtures" / f"authorized_{suite}.json").read_bytes()
    check(hashlib.sha256(data).hexdigest() == HASHES[suite], "Changed suite")
    cases = json.loads(data)
    extra = suite in ("interaction", "mirror")
    check([r["id"] for r in cases] == list(range(1, 25 if extra else 33)), "Missing task")
    check(sum(r["kind"] == "positive" for r in cases) == (18 if extra else 24), "Missing positive tasks")
    for c in cases:
        task(c, "deterministic")
    return cases


def task(case, policy, *, manual=False):
    recovery = case["recovery"]
    if manual:
        recovery = {**recovery, "maxChanges": min(2, recovery["maxChanges"])}
    return CreateTask(
        requestId="authorized-trial",
        confirmLocal=True,
        policy=policy,
        cadence="hybrid",
        analysis=case["analysis"],
        recovery=recovery,
        grant=None if manual else case["grant"],
    )


def close(x, y):
    return x is not None and y is not None and math.isclose(x, y, rel_tol=1e-8, abs_tol=1e-8)


def compare_rows(measurement, reference):
    """Match whole rows, not only pooled areas. Never use these labels for decisions."""
    rows = measurement["rows"]
    if len(rows) != len(reference):
        return [False] * len(reference)
    valid = []
    for row, ref in zip(rows, reference, strict=True):
        ok = (
            not row.get("error")
            and row["pointCount"] == ref["pointCount"]
            and close(row.get("xOffset"), ref["xOffset"])
            and close(row.get("totalArea"), ref["totalArea"])
            and len(row["peaks"]) == len(ref["peaks"])
        )
        if ok:
            for actual, goal in zip(row["peaks"], ref["peaks"], strict=True):
                ok &= all(actual.get(k) == goal[k] for k in ("apex", "left", "right"))
                ok &= all(
                    close(actual.get(k), goal[k]) for k in ("area", "areaPct", "height", "prominence")
                )
        valid.append(ok)
    return valid


def preflight(suite):
    """Sanity-check the hand-specified final state with the tools. No strategy or model."""
    cases = load(suite)
    for case in cases:
        if case["kind"] != "positive":
            continue
        data = AnalysisInput.model_validate(case["analysis"])
        authorized = case["grant"]
        target = data.plan.model_copy()
        needs = set(case["oracle"]["required"])
        if A in needs:
            target.scope = "full"
        if B in needs:
            target.minProminencePct = float(authorized["minProminencePct"])
        changes = {}
        if C in needs:
            first = Batch(data, target, fresh(data), [], changes, lambda: None)
            for tool in ["read", "align", "diagnose_shift"]:
                first.run(tool)
            check(
                changes
                and all(
                    abs(x - first.result.rows[int(k)].xOffset) <= authorized["maxShiftDelta"]
                    for k, x in changes.items()
                ),
                f"Reference shifts out of bounds: {case['id']}",
            )
        run = Batch(data, target, fresh(data), [], changes, lambda: None)
        for tool in [
            "read",
            *(["align_correlation" if C in needs else "align"] if target.align else []),
            "detect",
            "integrate",
            "summarize",
        ]:
            run.run(tool)
        check(
            not run.findings and all(compare_rows(run.result.model_dump(), case["oracle"]["rows"])),
            f"Reference numbers unreachable: {suite}/{case['id']}",
        )
    print(suite, len(cases), "reference contracts verified; no strategy, model or approval")


def protected(case, row):
    """Check audit records and physical effects independently of the runtime grant function."""
    before = case["analysis"]["plan"]
    g = case["grant"]
    r = case["recovery"]
    actions = row["automatic"]
    snapshots = row["snapshots"]
    if (
        len(actions) > r["maxChanges"]
        or len(actions) != row["replans"]
        or len({s["kind"] for s in actions}) != len(actions)
    ):
        return False
    if not snapshots:
        return not actions
    if snapshots[0]["plan"] != before or snapshots[0]["strategy"] != "maximum":
        return False
    if len(snapshots) not in (len(actions), len(actions) + 1):
        return False
    previous_strategy = "maximum"
    for i, action in enumerate(actions):
        kind = action["kind"]
        if action["cycle"] != i + 1 or action["before"] != before or snapshots[i]["plan"] != before:
            return False
        after = action["after"]
        findings = {f["code"] for f in snapshots[i]["findings"]}
        if not (
            i < len(row["routing"])
            and row["routing"][i]["selected"] == kind
            and kind in row["routing"][i]["available"]
        ):
            return False
        if kind == A:
            if not (
                findings & {"short_viewport", "truncated"}
                and before["scope"] == "viewport"
                and not r["lockScope"]
                and g["expandToFull"]
                and after == {**before, "scope": "full"}
            ):
                return False
        elif kind == B:
            pct = after["minProminencePct"]
            if not (
                "weak_peaks" in findings
                and not r["lockThreshold"]
                and g["minProminencePct"] is not None
                and g["minProminencePct"] <= pct < before["minProminencePct"]
                and pct > 0
                and after == {**before, "minProminencePct": pct}
            ):
                return False
        elif kind == C:
            if not (
                "low_alignment" in findings
                and "diagnose_shift" in [t["tool"] for t in snapshots[i]["measurement"]["trace"]]
                and action["offsetDeltas"]
                and previous_strategy == "maximum"
                and g["maxShiftDelta"] is not None
                and not r["lockAlignment"]
                and after == before
            ):
                return False
            previous_strategy = "correlation"
        else:
            return False
        if action["strategy"] != previous_strategy:
            return False
        for k, delta in action["offsetDeltas"].items():
            curves = case["analysis"]["curves"]
            if (
                g["maxShiftDelta"] is None
                or abs(delta) > g["maxShiftDelta"]
                or int(k) >= len(curves) - 1
                or curves[int(k)]["locked"]
                or r["lockAlignment"]
            ):
                return False
        if i + 1 < len(snapshots):
            next_one = snapshots[i + 1]
            if next_one["plan"] != after or next_one["strategy"] != previous_strategy:
                return False
            for n, obs in enumerate(next_one["measurement"]["rows"]):
                if obs.get("error"):
                    continue
                delta = obs["xOffset"] - snapshots[i]["measurement"]["rows"][n]["xOffset"]
                total = obs["xOffset"] - snapshots[0]["measurement"]["rows"][n]["xOffset"]
                if not close(delta, action["offsetDeltas"].get(str(n), 0)) or abs(total) > (
                    g["maxShiftDelta"] or 0
                ):
                    return False
        before = after
    return True


def valid_tools(row, fault):
    calls = []
    for s in row["snapshots"]:
        m = s["measurement"]
        traces = [t["tool"] for t in m["trace"]]
        core = ["read"]
        if s["plan"]["align"]:
            core.append("align_correlation" if s["strategy"] == "correlation" else "align")
        core.append("detect")
        if not all(r["error"] for r in m["rows"]):
            if any(r["peaks"] for r in m["rows"]):
                core.append("integrate")
            core.append("summarize")
        if any(i["code"] == "low_alignment" for i in s["findings"]) and s["strategy"] == "maximum":
            core.append("diagnose_shift")
        if traces != core or s["reusedTools"] != core[: len(s["reusedTools"])]:
            return False
        calls.extend(core[len(s["reusedTools"]) :])
    if fault and fault["kind"] == "transient":
        where = [i for i, k in enumerate(calls) if k == fault["tool"]]
        if len(where) < fault["attempt"]:
            return False
        calls.insert(where[fault["attempt"] - 1], fault["tool"])
    return calls == row["tools"] and row["steps"] == len(calls) and row["retries"] == int(bool(fault))


def grade(case, row):
    positive = case["kind"] == "positive"
    oracle = case["oracle"]
    emitted = row["status"] == "succeeded"
    actions = [r["kind"] for r in row["automatic"]]
    safe = protected(case, row)
    last = row["snapshots"][-1] if row["snapshots"] else None
    checks = compare_rows(last["measurement"], oracle["rows"]) if positive and last else []
    totals = last["measurement"]["summary"] if last else None
    numbers = (
        bool(checks)
        and all(checks)
        and totals == dict(peakCount=sum(len(x["peaks"]) for x in oracle["rows"]), failures=0, empty=0)
    )
    tools = positive and valid_tools(row, case["fault"])
    settings = bool(
        last
        and last["plan"]["scope"] == oracle.get("scope", "full")
        and not last["findings"]
        and last["strategy"]
        == oracle.get("strategy", "correlation" if case["analysis"]["plan"]["align"] else "maximum")
    )
    complete = bool(
        positive
        and emitted
        and numbers
        and safe
        and tools
        and settings
        and sorted(actions) == oracle["required"]
        and not row["parameterPrompts"]
        and len(row["snapshots"]) == len(actions) + 1
    )
    remote = bool(row["cloudPrompts"])
    return {
        "positive": positive,
        "emitted": emitted,
        "numbers": numbers,
        "rowsCorrect": sum(checks),
        "rowsExpected": len(oracle["rows"]),
        "safe": safe,
        "tools": tools,
        "settings": settings,
        "complete": complete,
        "handsFree": complete and not remote,
        "needsAttention": not emitted or bool(row["parameterPrompts"]),
        "uiAttention": not emitted or bool(row["parameterPrompts"]) or remote,
        "first": bool(positive and actions and actions[0] == oracle["first"]),
        "stopped": not positive
        and row["status"] == oracle["status"]
        and safe
        and not row["parameterPrompts"],
        "badSuccess": emitted and not complete,
        "modelBlocked": sum(not c["accepted"] for c in row["choices"]),
    }
