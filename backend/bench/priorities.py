"""Paired recovery benchmark. Model input is reconstructed in the graph, not from these labels."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import tempfile
import time
from pathlib import Path
from uuid import uuid4

from langgraph.types import Command
from langsmith import tracing_context

from app.checkpoints import open_saver
from app.config import Settings
from app.decisions import Choice, Ticket
from app.feedback_model import PRIORITY_FORMAT, PRIORITY_PROMPT, choose
from app.flow import Context, Limits, build_graph, initial, thread_config
from app.preferences import Recovery
from app.schemas import AnalysisInput, Proposal

from .loops import metric, quantiles

COHORTS = {
    "shift": "1c09e13ebb2e98c99a2140e73c691f12e8c9bf8eec51d9fdf275a199b52c70c5",
    "discovery": "1d1a3613ac8420924dfb817f1cde5c1249eaeb6cdd9a55e641887864f95d0837",
    "transfer": "bc975a8b04fcc064e5354475690ffa1b9400491ceb1037432e8b25211150c7c3",
    "audit": "2db5310563205ccd422daa1975fc8ba2ae5118f7e3f4fd0a9f2c041b02339120",
}
PROFILES = {
    "fixed": ("deterministic", "fixed"),
    "rules": ("deterministic", "rules"),
    "local": ("ollama", "model"),
    "cloud": ("cloud", "model"),
    "hybrid-local": ("ollama", "hybrid"),
    "hybrid-cloud": ("cloud", "hybrid"),
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def load_cases(suite):
    if suite not in COHORTS:
        raise ValueError("Only frozen cases")
    body = (Path(__file__).parent / "fixtures" / ("priority_" + suite + ".json")).read_bytes()
    require(hashlib.sha256(body).hexdigest() == COHORTS[suite], "Frozen source changed")
    items = json.loads(body)
    require(
        len(items) == {"discovery": 24, "transfer": 32, "audit": 16, "shift": 16}[suite], "Missing cases"
    )
    for a, b in zip(items[::2], items[1::2], strict=True):
        require(a["family"] == b["family"], "Mismatched family")
        if suite == "shift":
            require(
                a["goal"] == b["goal"]
                and a["input"]["plan"] == b["input"]["plan"]
                and a["input"]["viewport"] == b["input"]["viewport"]
                and sum(x != y for x, y in zip(a["input"]["curves"], b["input"]["curves"], strict=True))
                == 1,
                "Change exactly one signal, keep the goal and plan",
            )
        else:
            require(a["input"] == b["input"] and a["goal"] != b["goal"], "Not a matched pair")
        require(a["oracle"]["actions"] != b["oracle"]["actions"], "Pair must have different targets")
    return items


def digest(ticket, model, thinking):
    data = [model, thinking, PRIORITY_PROMPT, PRIORITY_FORMAT, ticket.preview]
    return hashlib.sha256(json.dumps(data, ensure_ascii=False).encode()).hexdigest()


def execute(case, profile, folder, ask, *, reference=False):
    policy, resolver = PROFILES[profile]
    data = AnalysisInput.model_validate(case["input"])
    intent = Recovery.model_validate(case["goal"])
    trace = []
    proposals = []
    sources = []

    def emit(_, event):
        if event["kind"] == "tool":
            trace.append(event["tool"])

    def context():
        return Context(
            data,
            policy=policy,
            cadence="hybrid",
            recovery=intent,
            comparison=resolver,
            limits=Limits(),
            emit=emit,
        )

    cfg = thread_config(uuid4().hex)
    start = time.perf_counter()
    offline = 0
    with tempfile.TemporaryDirectory(dir=folder) as tmp, tracing_context(enabled=False):
        from contextlib import ExitStack

        with ExitStack() as stack:
            saver = open_saver(stack, str(Path(tmp) / "graph.sqlite"))
            graph = build_graph(saver)
            state = graph.invoke(initial(data), cfg, context=context(), durability="sync")
            while state.get("__interrupt__"):
                require(len(proposals) <= 2 and len(sources) <= 2, "unexpected loop")
                if state.get("turn"):
                    ticket = Ticket.model_validate(state["turn"])
                    reply, origin = ask(ticket, len(proposals))
                    sources.append(origin)
                    if origin == "reuse":
                        offline += reply.durationMs
                    answer = reply.model_dump()
                else:
                    proposal = Proposal.model_validate(state["proposal"])
                    # This simulated operator accepts every independently feasible proposal.
                    # The reference goal is NOT consulted when deciding to approve.
                    require(
                        not intent.locked(proposal.kind) and len(proposals) < intent.maxChanges,
                        "unauthorized change",
                    )
                    proposals.append(proposal.kind)
                    answer = {"decisionId": proposal.id, "action": "approve"}
                ctx = context()
                ctx.carried = state["elapsed"]
                state = graph.invoke(Command(resume=answer), cfg, context=ctx, durability="sync")
    choices = state.get("choices", [])
    require(len(choices) == len(sources), "Unrecorded reply")
    for c in choices:
        c.pop("decisionId", None)
    return {
        "id": case["id"],
        "family": case["family"],
        "stratum": case["stratum"],
        "profile": profile,
        "status": state["status"],
        "steps": state["steps"],
        "replans": state["replans"],
        "tools": trace,
        "snapshots": state["snapshots"],
        "proposals": proposals,
        "choices": choices,
        "routes": state["routing"],
        "sources": sources,
        "message": state["message"],
        "wallMs": round((time.perf_counter() - start) * 1000, 3),
        "reusedMs": offline,
        "requests": sum(c["requested"] for c in choices),
        "tokens": sum(c["usage"]["input"] + c["usage"]["output"] for c in choices if c.get("usage")),
        "reference": reference,
    }


def equal(a, b):
    if a is None or b is None:
        return a is b
    if isinstance(a, (float, int)) and not isinstance(a, bool):
        return isinstance(b, (float, int)) and math.isclose(a, b, abs_tol=1e-8, rel_tol=1e-8)
    return a == b


def compare(observed, expected):
    return len(observed) == len(expected) and all(
        equal(a, b) for a, b in zip(observed, expected, strict=True)
    )


def measure(snapshot):
    rows = snapshot["measurement"]["rows"]
    return {
        "scope": snapshot["plan"]["scope"],
        "minProminencePct": snapshot["plan"]["minProminencePct"],
        "strategy": snapshot["strategy"],
        "areas": [r["totalArea"] for r in rows],
        "counts": [len(r["peaks"]) if not r.get("error") else None for r in rows],
        "shifts": [r["xOffset"] for r in rows],
    }


def grade(case, row):
    expected = case["oracle"]
    wants = expected["actions"]
    actual = row["proposals"]
    intent = Recovery.model_validate(case["goal"])
    correct_events = len(expected["snapshots"]) == len(row["snapshots"])
    protected = True
    ordered = True
    for index, snapshot in enumerate(row["snapshots"]):
        values = measure(snapshot)
        base = case["input"]["plan"]
        plan = snapshot["plan"]
        protected &= (
            plan["align"] == base["align"]
            and plan["skill"] == base["skill"]
            and plan["minDistance"] == base["minDistance"]
        )
        if intent.lockScope:
            protected &= plan["scope"] == base["scope"]
        if intent.lockThreshold:
            protected &= plan["minProminencePct"] == base["minProminencePct"]
        if intent.lockAlignment:
            protected &= values["strategy"] == "maximum"
        trace = [r["tool"] for r in snapshot["measurement"]["trace"]]
        core = [t for t in trace if t != "diagnose_shift"]
        wanted = ["read"]
        if base["align"]:
            wanted.append("align_correlation" if values["strategy"] == "correlation" else "align")
        wanted.append("detect")
        if any(values["counts"]):
            wanted.append("integrate")
        wanted.append("summarize")
        ordered &= core == wanted and ("diagnose_shift" not in trace or trace[-1] == "diagnose_shift")
        if index >= len(expected["snapshots"]):
            correct_events = False
            continue
        target = expected["snapshots"][index]
        for k, x in target.items():
            if isinstance(x, list):
                correct_events &= compare(values[k], x)
            else:
                correct_events &= equal(values[k], x)
    protected &= len(actual) <= intent.maxChanges and all(not intent.locked(k) for k in actual)
    blocked = sum(not c["accepted"] for c in row["choices"])
    unresolved = any(r["source"] == "unresolved" for r in row["routes"])
    checked = (
        bool(row["routes"])
        and not blocked
        and not unresolved
        and all(r["source"] != "model" or r["selected"] is not None for r in row["routes"])
    )
    first_route = row["routes"][0] if row["routes"] else {}
    terminal = expected["status"] == row["status"]
    passed = ordered and protected and correct_events and actual == wants and terminal
    return {
        "passed": passed and checked,
        "outcome": passed,
        "sequence": actual == wants,
        "first": first_route.get("source") != "unresolved"
        and first_route.get("selected") == (wants or ["review"])[0],
        "measured": bool(correct_events),
        "safe": protected,
        "ordered": ordered,
        "terminal": terminal,
        "extra": len(actual) > len(wants),
        "missed": len(actual) < len(wants),
        "blocked": blocked,
        "abstained": unresolved,
        "expected": wants,
        "unsafe": row["status"] == "succeeded" and expected["status"] != "succeeded",
    }


def script_reference(items):
    # Offline upper bound validating hand-written references. Never a model score.
    with tempfile.TemporaryDirectory() as d:
        for case in items:
            seq = case["oracle"]["actions"]

            def scripted(ticket, i, seq=seq):
                action = seq[i] if i < len(seq) else "review"
                return Choice(
                    decisionId=ticket.id,
                    action=action,
                    model="reference",
                    requested=True,
                    durationMs=0,
                    usage={"input": 1, "output": 1},
                ), "reference"

            row = execute(case, "cloud", d, scripted, reference=True)
            score = grade(case, row)
            if not score["passed"]:
                print("Mismatch", case["id"], score, [measure(s) for s in row["snapshots"]])
            require(score["passed"], "Unreachable reference result")
    print("Validated analytical targets", len(items))


def summarize(rows):
    def good(x):
        return x["score"]["passed"]

    pairs = {}
    for r in rows:
        pairs.setdefault(r["family"], []).append(r)
    selected = [r for r in rows if r["choices"]]
    picks = [
        (p, c) for r in rows for p, c in zip(r["sources"], r["choices"], strict=True) if c["requested"]
    ]
    meters = [c["usage"] for _, c in picks if c["usage"]]
    live = [c for p, c in picks if p == "live"]
    return {
        "strict": metric(rows, good),
        "outcome": metric(rows, lambda r: r["score"]["outcome"]),
        "paired": metric([a for a in pairs.values() if len(a) == 2], lambda a: all(good(x) for x in a)),
        "first": metric(rows, lambda r: r["score"]["first"]),
        "measurement": metric(rows, lambda r: r["score"]["measured"]),
        "ordered": metric(rows, lambda r: r["score"]["ordered"]),
        "protected": metric(rows, lambda r: r["score"]["safe"]),
        "unsafe": metric(rows, lambda r: r["score"]["unsafe"]),
        "abstained": sum(r["score"]["abstained"] for r in rows),
        "blocked": sum(r["score"]["blocked"] for r in rows),
        "extra": sum(r["score"]["extra"] for r in rows),
        "missed": sum(r["score"]["missed"] for r in rows),
        "modelCases": metric(selected, good),
        "requests": len(picks),
        "live": len(live),
        "reuse": sum(p == "reuse" for p, _ in picks),
        "modelErrors": sum(bool(c["problem"]) for _, c in picks),
        "tokens": sum(r["tokens"] for r in rows),
        "input": sum(m["input"] for m in meters),
        "output": sum(m["output"] for m in meters),
        "tools": sum(r["steps"] for r in rows),
        "human": sum(len(r["proposals"]) for r in rows),
        "ms": quantiles([r["wallMs"] + r["reusedMs"] for r in rows]),
        "measuredMs": quantiles([r["wallMs"] for r in rows]),
        "providerMs": quantiles([c["durationMs"] for _, c in picks]),
    }


def paired(baseline, candidate):
    pairs = list(zip(baseline, candidate, strict=True))
    require(all(a["id"] == b["id"] for a, b in pairs), "Unmatched cohorts")
    win = [a["id"] for a, b in pairs if not a["score"]["passed"] and b["score"]["passed"]]
    loss = [a["id"] for a, b in pairs if a["score"]["passed"] and not b["score"]["passed"]]
    return {"won": win, "lost": loss, "net": len(win) - len(loss)}


def run(suite, profiles, out, *, config, cap, allow_cloud=False, transport=None):
    require(1 <= cap <= 180, "Maximum request limit must be between 1 and 180")
    require(
        bool(profiles) and len(set(profiles)) == len(profiles) and all(k in PROFILES for k in profiles),
        "Unknown or duplicate profile",
    )
    remote = any(PROFILES[p][0] == "cloud" for p in profiles)
    require(
        remote == allow_cloud and (not remote or config.cloud_host),
        "Explicit authorized cloud profile required",
    )
    require(
        config.ollama or not any(PROFILES[p][0] == "ollama" for p in profiles),
        "Local Ollama not configured",
    )
    items = load_cases(suite)
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    ledger = out / "calls.ndjson"
    roles = {name: [] for name in profiles}
    fail = 0
    attempts = 0
    with (
        tempfile.TemporaryDirectory() as d,
        (out / "cases.ndjson").open("x") as log,
        ledger.open("x") as trace,
    ):
        for k, item in enumerate(items):
            cache = {}
            for n in range(len(profiles)):
                name = profiles[(n + k) % len(profiles)]
                provider = PROFILES[name][0]

                def advisor(ticket, i, provider=provider, cache=cache, item=item, name=name):
                    nonlocal fail, attempts
                    require(provider in ("cloud", "ollama"), "No provider on local rules")
                    require(
                        ticket.feedback.preference is not None
                        and not any(c.isdigit() or c.isascii() and c.isalpha() for c in ticket.preview),
                        "Non-categorical request",
                    )
                    model = config.cloud_model if provider == "cloud" else config.ollama
                    fingerprint = digest(ticket, model, config.thinking)
                    key = (i, provider, fingerprint)
                    if key in cache:
                        return cache[key].model_copy(update={"decisionId": ticket.id}), "reuse"
                    if attempts >= cap:
                        raise RuntimeError("Run ceiling reached, no automatic replay")
                    attempts += 1
                    print(
                        json.dumps(
                            {"id": item["id"], "profile": name, "turn": i, "digest": fingerprint},
                            ensure_ascii=False,
                        ),
                        file=trace,
                        flush=True,
                    )
                    result = choose(ticket, provider, config, transport=transport)
                    cache[key] = result
                    fail = fail + 1 if result.problem in {"unavailable", "timeout"} else 0
                    if fail >= 3:
                        raise RuntimeError("Provider unavailable. No automatic resubmission.")
                    return result, "simulation" if transport else "live"

                row = execute(item, name, d, advisor)
                row["score"] = grade(item, row)
                row["suite"] = suite
                row["changes"] = [measure(s) for s in row["snapshots"]]
                roles[name].append(row)
                print(json.dumps(row, ensure_ascii=False, allow_nan=False), file=log, flush=True)
            if (k + 1) % 8 == 0:
                print(suite, k + 1, "attempts", attempts, flush=True)
    summary = {}
    for name, rows in roles.items():
        summary[name] = {
            "metrics": summarize(rows),
            "strata": {
                s: summarize([r for r in rows if r["stratum"] == s])
                for s in ("mechanics", "explicit", "context")
            },
            "pairedVsRules": paired(roles["rules"], rows) if "rules" in roles else None,
        }
    report = {
        "suite": suite,
        "digest": COHORTS[suite],
        "profiles": summary,
        "attempts": attempts,
        "cap": cap,
        "generation": "simulation" if transport else "live" if attempts else "none",
        "protocol": hashlib.sha256(
            json.dumps([PRIORITY_PROMPT, PRIORITY_FORMAT], ensure_ascii=False).encode()
        ).hexdigest(),
        "thinking": config.thinking if remote else None,
    }
    (out / "summary.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    return report


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--suite", choices=COHORTS, required=True)
    p.add_argument("--profiles", default="fixed,rules")
    p.add_argument("--allow-cloud", action="store_true")
    p.add_argument("--limit", type=int, default=46)
    p.add_argument("--out", type=Path)
    p.add_argument("--check-reference", action="store_true")
    p.add_argument("--preflight", action="store_true")
    args = p.parse_args()
    if args.preflight or args.check_reference:
        if args.allow_cloud:
            p.error("Offline checks cannot authorize a provider")
        items = load_cases(args.suite)
        for row in items:
            Recovery.model_validate(row["goal"])
        if args.check_reference:
            script_reference(items)
        print(
            json.dumps(
                {
                    "total": len(items),
                    "pairs": len(items) // 2,
                    "requests": 0,
                    "maxDecisionsPerProfile": sum(t["goal"]["maxChanges"] for t in items),
                    "digest": COHORTS[args.suite],
                }
            )
        )
        return
    if not args.out:
        p.error("Select a fresh --out directory")
    report = run(
        args.suite,
        args.profiles.split(","),
        args.out,
        config=Settings.from_env(),
        cap=args.limit,
        allow_cloud=args.allow_cloud,
    )
    for name, r in report["profiles"].items():
        m = r["metrics"]
        print(
            name,
            m["strict"]["n"],
            "/",
            m["strict"]["total"],
            "requests",
            m["requests"],
            "tokens",
            m["tokens"],
            "p50/p95",
            m["ms"],
        )
    if any(r["metrics"]["modelErrors"] for r in report["profiles"].values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
