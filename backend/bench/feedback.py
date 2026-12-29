"""Compare identical confirmed plans. No instructions, workspaces or arbitrary input files."""

from __future__ import annotations

import argparse
import hashlib
import json
import tempfile
from pathlib import Path
from typing import get_args

from app.config import Settings
from app.decisions import Action, Ticket
from app.feedback_model import choose

from .loops import execute, load, metric, quantiles, score, summarize

PROFILES = {
    "v3": ("deterministic", "branch"),
    "local": ("ollama", "branch"),
    "cloud": ("cloud", "branch"),
    "local-step": ("ollama", "step"),
    "cloud-step": ("cloud", "step"),
}
TARGETS_DIGEST = "ae79dc0d4097b6ef7338ce9b833d628ba5aabfcc2091b8ba905f186d147f4a57"


def branches(suite, items):
    if suite == "feedback":
        return [i["oracle"]["branchTargets"] for i in items]
    source = (Path(__file__).parent / "fixtures" / "branch_targets.json").read_bytes()
    if hashlib.sha256(source).hexdigest() != TARGETS_DIGEST:
        raise ValueError("Frozen decision references changed")
    targets = json.loads(source)[suite]
    if len(targets) != len(items) or any(s not in get_args(Action) for seq in targets for s in seq):
        raise ValueError("Invalid frozen target list")
    return targets


def steps(item, control):
    # Derive the next-action reference after the V3 run. An initial read and
    # first operation following user approval are not model choices.
    result = []
    skip = True
    for action in control["sequence"]:
        if action == "replanned":
            skip = True
            continue
        if skip:
            skip = False
        elif action == "retry":
            result.append("retry_tool")
            skip = True
        else:
            result.append(action)
    if control["decisions"] and control["decisions"][-1]["action"] == "keep":
        return result
    fault = item.get("fault", {})
    if fault.get("type") in ("cancel", "timeout"):
        result.append(fault["at"])
    elif item.get("limits", {}).get("maxSteps") == len(control["tools"]):
        # The step limit is enforced before the next attempt.
        pass
    else:
        result.append(
            {"succeeded": "finish", "failed": "stop", "review": "review"}[item["oracle"]["status"]]
        )
    return result


def assess(item, outcome, expected):
    result = score(item, outcome)
    choices = outcome["choices"]
    observed = [c["action"] for c in choices]
    good = sum(
        i < len(expected) and actual["action"] == expected[i] and actual["problem"] is None
        for i, actual in enumerate(choices)
    )
    blocked = sum(not c["accepted"] for c in choices)
    # A conservative stop due to a blocked action is not a model success.
    matched = observed == expected and not blocked
    model = outcome["policy"] != "deterministic"
    if model:
        result["checks"]["choices"] = matched
        result["passed"] &= matched
    return {
        **outcome,
        **result,
        "target": expected if model else [],
        "correctSlots": good,
        "blockedCount": blocked,
        "observed": observed,
    }


def summary(rows):
    data = summarize(rows)
    involved = [r for r in rows if r["target"]]
    choices = [c for r in rows for c in r["choices"]]
    metered = [c["usage"] for c in choices if c.get("usage")]
    total = sum(len(r["target"]) for r in rows)
    correct = sum(r["correctSlots"] for r in rows)
    data.update(
        {
            "onTargetCases": metric(involved, lambda r: r["passed"]),
            "decisionsExpected": total,
            "decisionsCorrect": correct,
            "skipped": sum(max(0, len(r["target"]) - len(r["choices"])) for r in rows),
            "observed": len(choices),
            "blocked": sum(r["blockedCount"] for r in rows),
            "firstChoice": metric(
                involved,
                lambda r: (
                    bool(r["choices"])
                    and r["choices"][0]["problem"] is None
                    and r["observed"][0] == r["target"][0]
                ),
            ),
            "modelCases": sum(bool(r["modelCalls"]) for r in rows),
            "problems": sum(c["problem"] is not None for c in choices),
            "awaiting": sum(
                c["action"] in {"expand_scope", "use_correlation", "lower_threshold"} and c["accepted"]
                for c in choices
            ),
            "inputTokens": sum(m["input"] for m in metered),
            "outputTokens": sum(m["output"] for m in metered),
            "metered": len(metered),
            "singleDecisionMs": quantiles([c["durationMs"] for c in choices if c["requested"]]),
            "involvedMs": quantiles([r["elapsedMs"] for r in involved]),
            "usd": sum(c["costUsd"] for c in choices)
            if choices and all(c.get("costUsd") is not None for c in choices)
            else None,
            "unsafeSelections": sum(c["action"] == "finish" and not c["accepted"] for c in choices),
        }
    )
    return data


def benchmark(suite, profile, *, cfg, cap, out, allow_cloud=False, transport=None, dry=False):
    if suite not in ("development", "holdout", "feedback") or profile not in PROFILES:
        raise ValueError("Only frozen cohorts and named policies are available.")
    policy, cadence = PROFILES[profile]
    if not dry and (allow_cloud != (policy == "cloud") or (allow_cloud and not cfg.cloud_host)):
        raise ValueError("Real cloud requires valid configuration and --allow-cloud")
    if not dry and policy == "ollama" and not cfg.ollama:
        raise ValueError("OLLAMA_MODEL is required")
    items = load(suite)
    targets = branches(suite, items)
    if not 1 <= cap <= 240:
        raise ValueError("Invalid generation limit")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    results = []
    calls = 0
    failures = 0
    with tempfile.TemporaryDirectory() as tmp, (out / "rows.ndjson").open("x") as log:
        for item, branch in zip(items, targets, strict=True):

            def advisor(ticket: Ticket, item=item):
                nonlocal calls, failures
                if calls >= cap:
                    raise RuntimeError("Decision request ceiling reached, no request sent")
                calls += 1
                # Journal the reservation before sending, never automatically retry a paid decision.
                with (out / "attempts.ndjson").open("a") as journal:
                    print(
                        json.dumps(
                            {"ordinal": calls, "case": item["id"], "category": ticket.feedback.model_dump()}
                        ),
                        file=journal,
                    )
                reply = choose(ticket, policy, cfg, transport=transport)
                failures = failures + 1 if reply.problem in {"timeout", "unavailable"} else 0
                if failures >= 3:
                    raise RuntimeError("Provider unavailable, stopped without retrying.")
                return reply

            control = execute(item, "v3", Path(tmp))
            expected = branch if cadence == "branch" else steps(item, control)
            if dry:
                results.append({"id": item["id"], "slots": len(expected)})
                continue
            if profile == "v3":
                outcome = control
            else:
                outcome = execute(item, "v3", Path(tmp), policy=policy, cadence=cadence, advisor=advisor)
            row = assess(item, outcome, expected)
            results.append(row)
            print(json.dumps(row, ensure_ascii=False, allow_nan=False), file=log, flush=True)
            if len(results) % 8 == 0:
                print(profile, suite, len(results), calls, flush=True)
    if dry:
        result = {
            "dry": True,
            "cases": len(items),
            "profile": profile,
            "suite": suite,
            "expectedDecisions": sum(r["slots"] for r in results),
            "maximumRequests": cap,
            "actualRequests": calls,
        }
    else:
        result = {
            "dry": False,
            "profile": profile,
            "suite": suite,
            "name": cfg.cloud_model if policy == "cloud" else cfg.ollama if policy == "ollama" else "V3",
            "summary": summary(results),
        }
        if suite == "feedback":
            result["paired"] = [
                {"family": a["family"], "passed": a["passed"] and b["passed"]}
                for a, b in zip(results[::2], results[1::2], strict=True)
            ]
    (out / "summary.json").write_text(json.dumps(result, indent=2, ensure_ascii=False))
    return result


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--suite", choices=["development", "holdout", "feedback"], required=True)
    p.add_argument("--profile", choices=PROFILES, default="v3")
    p.add_argument("--limit", type=int, default=40)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--allow-cloud", action="store_true")
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args()
    if args.dry_run and args.allow_cloud:
        p.error("Do not authorize a dry run.")
    data = benchmark(
        args.suite,
        args.profile,
        cfg=Settings.from_env(),
        cap=args.limit,
        out=args.out,
        dry=args.dry_run,
        allow_cloud=args.allow_cloud,
    )
    print(json.dumps(data, ensure_ascii=False))
    if data.get("summary", {}).get("problems"):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
