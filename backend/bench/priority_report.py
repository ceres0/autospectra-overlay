"""Offline review of paired decisions. Replay recorded choices, never regenerate a request."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import tempfile
from collections import defaultdict
from pathlib import Path

from app.decisions import ISSUES, LABELS, TOOLS, Choice, Judgement
from app.feedback_model import PRIORITY_FORMAT, PRIORITY_PROMPT
from app.preferences import RouteRecord

from .loops import metric
from .priorities import (
    COHORTS,
    PROFILES,
    digest,
    execute,
    grade,
    load_cases,
    measure,
    paired,
    require,
    summarize,
)
from .priority_capture import REPLAY_FIELDS, published, result_digest

COMPARISON = "fallback"
SOURCES = {
    "fixed": {"fixed", "guard"},
    "rules": {"fixed", "rules", "guard", "unresolved"},
    "model": {"model", "guard"},
    "hybrid": {"fixed", "rules", "guard", "model"},
}


def lines(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


class Journal:
    """Link each reuse to an earlier, identical inference in this same batch."""

    def __init__(self, entries, meta):
        self.entries = entries
        self.cursor = 0
        self.seen = {}
        self.thinking = meta["thinking"]
        require(len(self.entries) == meta["attempts"] <= meta["cap"], "Incomplete journal")
        require(meta["generation"] == ("live" if self.entries else "none"), "Live runs only")

    def check(self, row, turn, ticket, choice, origin):
        provider = PROFILES[row["profile"]][0]
        require(provider in {"cloud", "ollama"}, "Unexpected inference")
        if provider == "cloud":
            require(self.thinking in {"default", "qwen-off", "deepseek-off"}, "Missing model settings")

        def fingerprint():
            return digest(ticket, choice.model, self.thinking)

        if origin == "live":
            require(self.cursor < len(self.entries), "Unrecorded live attempt")
            entry = self.entries[self.cursor]
            self.cursor += 1
            # Historical local-only batches omitted the (unused by Ollama)
            # thinking setting. Resolve it from the journal once for that batch.
            if self.thinking is None:
                self.thinking = next(
                    (
                        x
                        for x in ("default", "qwen-off", "deepseek-off")
                        if digest(ticket, choice.model, x) == entry["digest"]
                    ),
                    None,
                )
            require(
                self.thinking is not None
                and entry
                == {"id": row["id"], "turn": turn, "profile": row["profile"], "digest": fingerprint()},
                "Changed turn or request digest",
            )
        key = (row["id"], turn, provider, fingerprint())
        values = choice.model_dump(exclude={"decisionId"})
        if origin == "reuse":
            require(self.seen.get(key) == values, "Mismatched or ungrounded reuse")
        else:
            require(origin == "live" and key not in self.seen, "Invalid or repeated source")
            self.seen[key] = values


def replay(case, row, temp, journal, *, compact=False):
    """Check the recorded branch at each fork against the recomputed admissible actions.

    Replaying via the four-action interrupt keeps old rule decisions fixed even
    after the resolver evolves. The interrupt has no client or credentials.
    """
    profile = row["profile"]
    require(not row["reference"] and profile in PROFILES, "Invalid source")
    _, kind = PROFILES[profile]
    require(all(case[k] == row[k] for k in ("id", "family", "stratum")), "Wrong case")
    routes = [RouteRecord.model_validate(r) for r in row["routes"]]
    require(
        all(r.source in SOURCES[kind] and r.cycle == i for i, r in enumerate(routes)), "Invalid routing"
    )
    require(
        len(row["choices"]) == len(row["sources"]) == sum(r.source == "model" for r in routes),
        "Missing model choice",
    )
    used = 0
    rerun_models = []

    def answer(ticket, turn):
        nonlocal used
        require(turn < len(routes), "Short trace")
        r = routes[turn]
        if r.source == "model":
            saved = row["choices"][used]
            if compact:
                # Public records contain a digest of the original request.
                # Rebuild the observation from the replayed tools and verify the digest below.
                saved["feedback"] = ticket.feedback.model_dump()
            pick = Judgement.model_validate({**saved, "decisionId": ticket.id})
            require(pick.feedback == ticket.feedback, "Observation mismatch")
            plain = Choice.model_validate(pick.model_dump(exclude={"feedback", "accepted", "applied"}))
            journal.check(row, turn, ticket, plain, row["sources"][used])
            used += 1
            rerun_models.append(saved)
            return plain, "recorded"
        require(r.source != "guard" and r.selected is not None, "Missing recorded decision")
        if r.source == "unresolved":
            require(r.selected == "review", "Unresolved branch must stop")
        rerun_models.append(None)
        return Choice(
            decisionId=ticket.id,
            action=r.selected,
            model="recorded-rule",
            requested=True,
            durationMs=0,
            usage={"input": 1, "output": 1},
        ), "recorded"

    rerun = execute(case, "cloud", temp, answer)
    measured = [measure(s) for s in rerun["snapshots"]]
    if compact:
        require(result_digest(rerun) == row.pop("result"), "Changed published measurement or tool trace")
        row.update({k: rerun[k] for k in REPLAY_FIELDS}, changes=measured)
    else:
        for key in REPLAY_FIELDS:
            require(row[key] == rerun[key], f"Numerical replay mismatch in {key}")
        require(row["changes"] == measured, "Changed measurement")
    for route, actual in zip(routes, rerun["routes"], strict=True):
        if compact:
            route.available = actual["available"]
            row["routes"][route.cycle] = route.model_dump()
        if route.source == "fixed":
            require(route.available and route.selected == route.available[0], "Changed default action")
        require(
            route.available == actual["available"]
            and route.selected == actual["selected"]
            and (route.source == "guard") == (actual["source"] == "guard"),
            "Changed branch",
        )
    for expected, actual in zip(rerun_models, rerun["choices"], strict=True):
        if expected is not None:
            require(expected == actual, "Changed model decision or validation")
        else:
            require(actual["accepted"], "Recorded local action no longer feasible")
    require(used == len(row["choices"]), "Extra model choice")
    require(row["requests"] == sum(c["requested"] for c in row["choices"]), "Changed call count")
    require(
        row["tokens"]
        == sum(c["usage"]["input"] + c["usage"]["output"] for c in row["choices"] if c.get("usage")),
        "Changed usage",
    )
    require(
        math.isfinite(row["wallMs"])
        and row["wallMs"] >= 0
        and row["reusedMs"]
        == sum(
            c["durationMs"] for o, c in zip(row["sources"], row["choices"], strict=True) if o == "reuse"
        ),
        "Invalid latency",
    )
    result = grade(case, row)
    if compact:
        require(row.pop("passed") == result["passed"], "Changed published score")
        row["score"] = {**result, "first": row.pop("first")}
    # Earlier reports also required later choices for the first-choice column.
    # Recompute that column only. Never replace a primary score.
    require({**row["score"], "first": result["first"]} == result, "Different scoring")
    return result


def verify_run(folder):
    return verify_batch(
        json.loads((folder / "summary.json").read_text()),
        lines(folder / "cases.ndjson"),
        lines(folder / "calls.ndjson"),
    )


def verify_batch(meta, records, entries, *, compact=False):
    suite = meta["suite"]
    items = load_cases(suite)
    require(meta["digest"] == COHORTS[suite], "Wrong suite hash")
    require(
        meta["protocol"]
        == hashlib.sha256(
            json.dumps([PRIORITY_PROMPT, PRIORITY_FORMAT], ensure_ascii=False).encode()
        ).hexdigest(),
        "Changed prompt",
    )
    journal = Journal(entries, meta)
    by_profile = {k: [] for k in meta["profiles"]}
    require(by_profile and set(by_profile) <= PROFILES.keys(), "Unknown profiles")
    require(len(records) == len(items) * len(by_profile), "Missing cases")
    corrected = 0
    with tempfile.TemporaryDirectory() as tmp:
        for i, row in enumerate(records):
            key = row["profile"]
            require(row["suite"] == suite and key in by_profile, "Wrong batch")
            index = i // len(by_profile)
            require(index == len(by_profile[key]), "Duplicate record or out of order")
            score = replay(items[index], row, tmp, journal, compact=compact)
            corrected += row["score"]["first"] != score["first"]
            row["score"] = score
            by_profile[key].append(row)
    require(journal.cursor == len(journal.entries), "Unfinished attempts")
    for name, rows in by_profile.items():
        held = meta["profiles"][name]["metrics"]
        actual = summarize(rows)
        require({**held, "first": actual["first"]} == actual, "Inconsistent aggregate")
    return suite, by_profile, corrected


def fallback(rules, fixed):
    """Post hoc sensitivity only. No label or success flag used to pick a route."""
    selections = []
    for rule, default in zip(rules, fixed, strict=True):
        require(rule["id"] == default["id"], "Unmatched fallback")
        require(
            not any(r["source"] == "unresolved" for r in rule["routes"][1:]),
            "Cannot splice a fallback after a prior decision",
        )
        selections.append(default if rule["routes"][0]["source"] == "unresolved" else rule)
    return selections


def pair_effect(baseline, candidate):
    """Descriptive two-sided sign test on the family-level pass-count differences."""
    comparison = paired(baseline, candidate)
    delta = defaultdict(int)
    for row, current in zip(baseline, candidate, strict=True):
        delta[row["family"]] += int(current["score"]["passed"]) - int(row["score"]["passed"])
    wins = sum(s > 0 for s in delta.values())
    losses = sum(s < 0 for s in delta.values())
    n = wins + losses
    p = min(1, 2 * sum(math.comb(n, i) for i in range(min(wins, losses) + 1)) / 2**n)
    return {**comparison, "familyWin": wins, "familyLoss": losses, "ties": len(delta) - n, "signP": p}


def decision_quality(rows):
    """Separate hard stops, soft-goal errors and genuinely resolved tasks."""
    items = load_cases(rows[0]["suite"])
    resolved = []
    review = []
    picks = []
    for row, item in zip(rows, items, strict=True):
        require(item["id"] == row["id"], "Mismatched reference")
        target = item["oracle"]
        (resolved if target["status"] == "succeeded" else review).append(row)
        choices = iter(row["choices"])
        for route in row["routes"]:
            if route["source"] != "model":
                continue
            answer = next(choices)
            cycle = route["cycle"]
            on_path = row["proposals"][:cycle] == target["actions"][:cycle]
            desired = (target["actions"][cycle:] or ["review"])[0]
            picks.append(
                {
                    "onPath": on_path,
                    "accepted": answer["accepted"],
                    "correct": on_path and answer["accepted"] and answer["action"] == desired,
                }
            )
    return {
        "resolved": metric(resolved, lambda r: r["score"]["passed"]),
        "reviewed": metric(review, lambda r: r["score"]["passed"]),
        "falseSuccess": metric(review, lambda r: r["status"] == "succeeded"),
        "actions": metric(picks, lambda c: c["correct"]),
        "offPath": sum(not c["onPath"] for c in picks),
        "wrongAdmitted": metric([c for c in picks if c["accepted"]], lambda c: not c["correct"]),
    }


def compare(runs):
    runs = dict(runs)
    if "rules" in runs and "fixed" in runs:
        runs[COMPARISON] = fallback(runs["rules"], runs["fixed"])
    if "rules" in runs:
        for key in ("hybrid-cloud", "hybrid-local"):
            if key not in runs:
                continue
            for control, candidate in zip(runs["rules"], runs[key], strict=True):
                if control["score"]["abstained"]:
                    require(candidate["routes"][0]["source"] == "model", "Unmatched hybrid decision")
                else:
                    require(
                        control["routes"] == candidate["routes"] and not candidate["choices"],
                        "Different rule versions",
                    )
    summary = {}
    for name, rows in runs.items():
        metrics = summarize(rows)
        metrics.update(decision_quality(rows))
        if name == COMPARISON:
            for key in ("measuredMs", "ms", "providerMs"):
                metrics[key] = {"p50": None, "p95": None}
        summary[name] = {
            "metrics": metrics,
            "strata": {
                s: summarize([r for r in rows if r["stratum"] == s])["strict"]
                for s in sorted({r["stratum"] for r in rows})
            },
            "vs": {k: pair_effect(runs[k], rows) for k in ("rules", COMPARISON) if k in runs},
        }
    return summary


def build(folders, *, original=False):
    batches = defaultdict(dict)
    corrected = 0
    require(bool(folders) != original, "Choose published records or new measurements")
    source = (
        (verify_batch(*parts, compact=True) for parts in published())
        if original
        else (verify_run(folder) for folder in folders)
    )
    for group, runs, changes in source:
        require(not runs.keys() & batches[group].keys(), "Separate first runs and regression runs")
        batches[group].update(runs)
        corrected += changes
    if original:
        require(
            set(batches) == set(COHORTS) and all(set(v) == set(PROFILES) for v in batches.values()),
            "Missing published batch",
        )
    totals = {}
    summaries = {}
    count = 0
    for suite, runs in batches.items():
        summaries[suite] = compare(runs)
        for name, rows in runs.items():
            count += len(rows)
            for row in rows:
                for origin, c in zip(row["sources"], row["choices"], strict=True):
                    if origin != "live" or not c["requested"]:
                        continue
                    meter = totals.setdefault(
                        PROFILES[name][0],
                        {"model": c["model"], "requests": 0, "input": 0, "output": 0, "unmetered": 0},
                    )
                    require(meter["model"] == c["model"], "Models differ across batches")
                    meter["requests"] += 1
                    if c["usage"]:
                        for k in ("input", "output"):
                            meter[k] += c["usage"][k]
                    else:
                        meter["unmetered"] += 1
    return {
        "summary": summaries,
        "stage": "original" if original else "regression",
        "runs": batches,
        "replayed": count,
        "providers": totals,
        "firstCorrections": corrected,
        "digests": {name: COHORTS[name] for name in batches},
        "prompt": PRIORITY_PROMPT,
        "menu": PRIORITY_FORMAT,
    }


def write_csv(data, folder):
    with (
        (folder / "tasks.csv").open("x", encoding="utf-8-sig", newline="") as f,
        (folder / "decisions.csv").open("x", encoding="utf-8-sig", newline="") as g,
    ):
        tasks = csv.writer(f)
        turns = csv.writer(g)
        flags = [
            "passed",
            "outcome",
            "first",
            "sequence",
            "measured",
            "safe",
            "unsafe",
            "ordered",
            "terminal",
            "extra",
            "missed",
            "abstained",
            "blocked",
        ]
        tasks.writerow(
            [
                "suite",
                "id",
                "family",
                "stratum",
                "profile",
                "preference",
                "expected",
                "proposed",
                "status",
                "expectedStatus",
                *flags,
                "steps",
                "replans",
                "requests",
                "tokens",
                "wallMs",
                "reusedMs",
            ]
        )
        turns.writerow(
            [
                "suite",
                "id",
                "profile",
                "cycle",
                "source",
                "available",
                "selected",
                "expectedAtCycle",
                "action",
                "origin",
                "accepted",
                "problem",
                "inputTokens",
                "outputTokens",
                "durationMs",
                "reason",
            ]
        )
        for suite, runs in data["runs"].items():
            cases = load_cases(suite)
            for name, rows in runs.items():
                for item, r in zip(cases, rows, strict=True):
                    prefix = [suite, r["id"]]
                    tasks.writerow(
                        [
                            *prefix,
                            r["family"],
                            r["stratum"],
                            name,
                            item["goal"]["brief"],
                            "|".join(r["score"]["expected"]),
                            "|".join(r["proposals"]),
                            r["status"],
                            item["oracle"]["status"],
                            *(r["score"][k] for k in flags),
                            *(
                                r[k]
                                for k in ("steps", "replans", "requests", "tokens", "wallMs", "reusedMs")
                            ),
                        ]
                    )
                    answers = iter(zip(r["sources"], r["choices"], strict=True))
                    for route in r["routes"]:
                        origin, pick = next(answers) if route["source"] == "model" else ("", {})
                        usage = pick.get("usage") or {}
                        turns.writerow(
                            [
                                *prefix,
                                name,
                                route["cycle"],
                                route["source"],
                                "|".join(route["available"]),
                                route["selected"],
                                (item["oracle"]["actions"][route["cycle"] :] or ["review"])[0],
                                pick.get("action"),
                                origin,
                                pick.get("accepted"),
                                pick.get("problem"),
                                usage.get("input"),
                                usage.get("output"),
                                pick.get("durationMs"),
                                route["reason"],
                            ]
                        )


def html(data):
    detail = {}
    for suite, runs in data["runs"].items():
        cases = []
        for i, case in enumerate(load_cases(suite)):
            rows = {}
            for key, records in runs.items():
                row = records[i]
                rows[key] = {
                    k: row[k]
                    for k in (
                        "score",
                        "status",
                        "routes",
                        "proposals",
                        "tools",
                        "changes",
                        "sources",
                        "tokens",
                        "wallMs",
                        "reusedMs",
                    )
                }
                rows[key]["issues"] = [
                    sorted({f["code"] for f in snap["findings"]}) for snap in row["snapshots"]
                ]
                rows[key]["picks"] = [
                    {k: c[k] for k in ("action", "accepted", "problem", "durationMs")}
                    for c in row["choices"]
                ]
            cases.append(
                {
                    "id": case["id"],
                    "stratum": case["stratum"],
                    "goal": case["goal"],
                    "align": case["input"]["plan"]["align"],
                    "oracle": case["oracle"],
                    "rows": rows,
                }
            )
        detail[suite] = cases
    public = {
        "summary": data["summary"],
        "cases": detail,
        "providers": data["providers"],
        "count": data["replayed"],
        "stage": data["stage"],
        "actions": LABELS,
        "tools": TOOLS,
        "issues": ISSUES,
    }
    payload = json.dumps(public, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace(
        "<", "\\u003c"
    )
    return Path(__file__).with_suffix(".html").read_text().replace("/*DATA*/", payload)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    source = p.add_mutually_exclusive_group(required=True)
    source.add_argument(
        "--run", type=Path, action="append", help="New run folder. Repeat to combine profiles."
    )
    source.add_argument("--published", action="store_true", help="Replay the frozen first-run decisions.")
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    if args.out.exists():
        p.error("Select a fresh output directory")
    result = build(args.run, original=args.published)
    page = html(result)
    args.out.mkdir(mode=0o700, parents=True)
    (args.out / "index.html").write_text(page)
    (args.out / "results.json").write_text(json.dumps(result, ensure_ascii=False, allow_nan=False))
    write_csv(result, args.out)
    print("Replayed", result["replayed"], "first-choice corrections", result["firstCorrections"])
    print(result["providers"])


if __name__ == "__main__":
    main()
