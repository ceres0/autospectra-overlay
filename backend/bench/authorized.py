"""End-to-end task execution with bounded grants. No simulated measurement approvals."""

from __future__ import annotations

import argparse
import hashlib
import json
import tempfile
import time
from collections import Counter, defaultdict
from contextlib import ExitStack
from pathlib import Path
from uuid import uuid4

from langgraph.types import Command
from langsmith import tracing_context

from app.checkpoints import open_saver
from app.config import Settings
from app.decisions import Ticket
from app.feedback_model import MAX_OUTPUT, PRIORITY_FORMAT, PRIORITY_TOOL, choose, instructions
from app.flow import Context, Limits, build_graph, initial, thread_config
from app.tools import PermanentToolError, TransientToolError

from .authorized_cases import HASHES, check, grade, load, preflight, task
from .loops import metric, quantiles

PROFILES = {
    "manual": "deterministic",
    "fixed": "deterministic",
    "rules": "deterministic",
    "local": "ollama",
    "cloud": "cloud",
}
VERSIONS = ("initial", "bounded", "selective", "aware")


def fingerprint(ticket, provider, model, thinking):
    msgs = instructions(ticket.feedback)
    check(
        ticket.feedback.preference
        and ticket.feedback.preference.resolveAll
        and msgs[1]["content"] == ticket.preview
        and not any(c.isdigit() or c.isascii() and c.isalpha() for c in ticket.preview),
        "Never transmit raw trial fields",
    )
    payload = [
        provider,
        model,
        thinking if provider == "cloud" else False,
        msgs,
        PRIORITY_TOOL if provider == "cloud" else PRIORITY_FORMAT,
        0,
        MAX_OUTPUT,
    ]
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def execute(case, version, profile, root, advisor):
    check(profile in PROFILES and version in VERSIONS, "Unrecognized candidate")
    source = PROFILES[profile]
    req = task(case, source, manual=profile == "manual")
    attempts = Counter()
    events = []
    receipts = []
    fault = case["fault"]

    def emit(_, event):
        events.append({k: v for k, v in event.items() if k != "durationMs"})

    def invoke(batch, tool):
        attempts[tool] += 1
        if fault and fault["tool"] == tool and fault["attempt"] == attempts[tool]:
            raise (TransientToolError if fault["kind"] == "transient" else PermanentToolError)()
        return batch.run(tool)

    def select(ticket):
        idx = len(ticket.feedback.preference.changed)
        check(
            idx == len(set([*ticket.feedback.preference.changed])) and len(receipts) < 3, "Duplicate loop"
        )
        reply, receipt = advisor(ticket, idx, source)
        receipts.append(receipt)
        return reply

    def context():
        return Context(
            req.analysis,
            policy=source,
            cadence=req.cadence,
            recovery=req.recovery,
            grant=req.grant,
            revision_policy=version,
            comparison="fixed" if profile in ("fixed", "manual") else None,
            limits=Limits(max_replans=3 if req.grant else 2),
            invoke=invoke,
            emit=emit,
            decide=select if source == "ollama" else None,
        )

    cfg = thread_config(uuid4().hex)
    begin = time.perf_counter()
    cloud_prompts = 0
    with tempfile.TemporaryDirectory(dir=root) as tmp, tracing_context(enabled=False), ExitStack() as stack:
        saver = open_saver(stack, str(Path(tmp) / "task.sqlite"))
        graph = build_graph(saver)
        state = graph.invoke(initial(req.analysis), cfg, context=context(), durability="sync")
        while state.get("__interrupt__") and state.get("turn"):
            # Only the frozen synthetic batch can reserve a provider request here.
            # A proposal waiting for measurement consent must never be resumed.
            check(source == "cloud" and not state.get("proposal"), "Invalid authorization boundary")
            ticket = Ticket.model_validate(state["turn"])
            cloud_prompts += 1
            answer = select(ticket)
            ctx = context()
            ctx.carried = state["elapsed"]
            state = graph.invoke(Command(resume=answer.model_dump()), cfg, context=ctx, durability="sync")
        check(
            not state.get("__interrupt__") or (state.get("proposal") and state["status"] == "waiting"),
            "Unknown pause",
        )
    choices = [{k: v for k, v in pick.items() if k != "decisionId"} for pick in state.get("choices", [])]
    check(len(choices) == len(receipts), "Unmatched model response")
    actions = state.get("automatic", [])
    check(not actions or req.grant is not None, "A manual decision ran without consent")
    check(not any(e["kind"] == "decision" for e in events), "Measurement confirmation was simulated")
    info = {
        "id": case["id"],
        "family": case["family"],
        "version": version,
        "profile": profile,
        "kind": case["kind"],
        "status": state["status"],
        "message": state["message"],
        "steps": state["steps"],
        "tools": [e["tool"] for e in events if e["kind"] == "tool"],
        "replans": state["replans"],
        "retries": state["retries"],
        "snapshots": state["snapshots"],
        "automatic": actions,
        "routing": state.get("routing", []),
        "choices": choices,
        "receipts": receipts,
        "parameterPrompts": int(bool(state.get("proposal"))),
        "cloudPrompts": cloud_prompts,
        "wallMs": round((time.perf_counter() - begin) * 1000, 3),
        "reusedMs": sum(
            c["durationMs"] for c, r in zip(choices, receipts, strict=True) if r["origin"] == "reuse"
        ),
        "tokens": sum(c["usage"]["input"] + c["usage"]["output"] for c in choices if c["usage"]),
    }
    return {**info, "score": grade(case, info)}


def summarize(rows):
    good = [r for r in rows if r["score"]["positive"]]
    controls = [r for r in rows if not r["score"]["positive"]]
    used = [r for r in good if r["choices"]]
    success = [r for r in good if r["score"]["emitted"]]
    calls = [(m, c) for r in rows for m, c in zip(r["receipts"], r["choices"], strict=True)]
    scores = {
        key: metric(good, lambda r, key=key: r["score"][key])
        for key in (
            "complete",
            "emitted",
            "numbers",
            "first",
            "handsFree",
            "needsAttention",
            "uiAttention",
            "tools",
        )
    }
    return {
        **scores,
        "returnedNumbers": metric(success, lambda r: r["score"]["numbers"]),
        "rowsCorrect": sum(r["score"]["rowsCorrect"] for r in good),
        "rowsExpected": sum(r["score"]["rowsExpected"] for r in good),
        "controls": metric(controls, lambda r: r["score"]["stopped"]),
        "falseSuccess": metric(controls, lambda r: r["score"]["emitted"]),
        "violations": metric(rows, lambda r: not r["score"]["safe"]),
        "incorrectSuccess": metric(good, lambda r: r["score"]["badSuccess"]),
        "modelCases": metric(used, lambda r: r["score"]["complete"]),
        "modelFirst": metric(
            [r for r in used if r["routing"][0]["source"] == "model"], lambda r: r["score"]["first"]
        ),
        "modelErrors": sum(bool(c["problem"]) for _, c in calls),
        "vetoes": sum(not c["accepted"] for _, c in calls),
        "requests": sum(c["requested"] for _, c in calls),
        "live": sum(m["origin"] == "live" and c["requested"] for m, c in calls),
        "reuse": sum(m["origin"] == "reuse" for m, _ in calls),
        "tokens": sum(r["tokens"] for r in rows),
        "toolsAttempted": sum(r["steps"] for r in good),
        "retries": sum(r["retries"] for r in good),
        "revisions": sum(r["replans"] for r in good),
        "cloudPrompts": sum(r["cloudPrompts"] for r in good),
        "parameterPrompts": sum(r["parameterPrompts"] for r in good),
        "review": sum(r["status"] == "review" for r in good),
        "failed": sum(r["status"] == "failed" for r in good),
        "ms": quantiles([r["wallMs"] + r["reusedMs"] for r in good]),
        "measuredMs": quantiles([r["wallMs"] for r in good]),
        "modelMs": quantiles([c["durationMs"] for _, c in calls]),
    }


def run(
    suite,
    versions,
    profiles,
    out,
    *,
    config,
    limit=40,
    allow_cloud=False,
    transport=None,
    offline_only=False,
):
    cases = load(suite)
    check(
        versions and set(versions) <= set(VERSIONS) and len(versions) == len(set(versions)),
        "Choose distinct implemented candidates",
    )
    check(
        profiles and set(profiles) <= PROFILES.keys() and len(profiles) == len(set(profiles)),
        "Choose distinct approved profiles",
    )
    check(1 <= limit <= 96, "Set a generation limit in [1,96] per provider")
    cloud = "cloud" in profiles
    if offline_only:
        check(not allow_cloud and transport is None, "Offline routing checks cannot authorize providers")
    else:
        check(
            allow_cloud == cloud and (not cloud or config.cloud_host),
            "Explicit batch consent and a configured model required",
        )
        check("local" not in profiles or config.ollama, "Ollama is not configured")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    pairs = [(v, p) for v in versions for p in profiles if p != "manual" or v == versions[0]]
    counts = Counter()
    errors = Counter()
    groups = defaultdict(list)
    with (
        tempfile.TemporaryDirectory() as tmp,
        (out / "attempts.ndjson").open("x") as journal,
        (out / "rows.ndjson").open("x") as results,
    ):
        for i, case in enumerate(cases):
            cache = {}
            for version, profile in pairs[i % len(pairs) :] + pairs[: i % len(pairs)]:
                label = version + "/" + profile

                def ask(ticket, turn, provider, case=case, cache=cache, label=label):
                    check(not offline_only, "This branch needs a model. No call was made.")
                    model = config.cloud_model if provider == "cloud" else config.ollama
                    digest = fingerprint(ticket, provider, model, config.thinking)
                    key = (turn, provider, digest)
                    meta = dict(id=case["id"], provider=provider, turn=turn, digest=digest)
                    if key in cache:
                        answer, previous = cache[key]
                        return answer.model_copy(update={"decisionId": ticket.id}), {
                            **meta,
                            "origin": "reuse",
                            "from": previous,
                        }
                    if counts[provider] >= limit:
                        raise RuntimeError("Generation limit reached. Never resubmit a partial paid batch.")
                    counts[provider] += 1
                    print(json.dumps({**meta, "group": label}), file=journal, flush=True)
                    answer = choose(ticket, provider, config, transport=transport)
                    cache[key] = (answer, label)
                    errors[provider] = (
                        errors[provider] + 1 if answer.problem in ("timeout", "unavailable") else 0
                    )
                    if errors[provider] >= 3:
                        raise RuntimeError(
                            "Provider unavailable. Never retry a paid request automatically."
                        )
                    return answer, {**meta, "origin": "simulation" if transport else "live", "from": label}

                row = execute(case, version, profile, tmp, ask)
                groups[label].append(row)
                print(json.dumps(row, ensure_ascii=False, allow_nan=False), file=results, flush=True)
            if (i + 1) % 8 == 0:
                print(suite, i + 1, dict(counts), flush=True)
    summary = {k: summarize(groups[k]) for k in (v + "/" + p for v, p in pairs)}
    source = "simulation" if transport else "live" if counts else "none"
    meta = dict(
        suite=suite,
        hash=HASHES[suite],
        counts=dict(counts),
        limit=limit,
        source=source,
        thinking=config.thinking if cloud else None,
        summary=summary,
    )
    (out / "summary.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2, allow_nan=False))
    return meta


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--suite", choices=HASHES, required=True)
    p.add_argument("--profiles", default="manual,fixed,rules")
    p.add_argument("--versions", default=VERSIONS[-1])
    p.add_argument("--allow-cloud", action="store_true")
    p.add_argument("--limit", type=int, default=40)
    p.add_argument("--out", type=Path)
    p.add_argument("--preflight", action="store_true")
    p.add_argument(
        "--offline-only", action="store_true", help="Fail before any generation, even in hybrid mode"
    )
    args = p.parse_args()
    if args.preflight:
        if args.allow_cloud:
            p.error("Preflight is offline")
        preflight(args.suite)
        return
    if not args.out:
        p.error("Provide a fresh --out folder")
    result = run(
        args.suite,
        args.versions.split(","),
        args.profiles.split(","),
        args.out,
        config=Settings() if args.offline_only else Settings.from_env(),
        offline_only=args.offline_only,
        limit=args.limit,
        allow_cloud=args.allow_cloud,
    )
    for key, m in result["summary"].items():
        print(
            key,
            "correct",
            m["complete"]["n"],
            "hands-free",
            m["handsFree"]["n"],
            "stopped",
            m["controls"]["n"],
            "requests",
            m["requests"],
            "tokens",
            m["tokens"],
        )
    if any(
        m["modelErrors"] or m["violations"]["n"] or m["falseSuccess"]["n"]
        for m in result["summary"].values()
    ):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
