"""Write a self-contained, offline comparison of the bounded recovery trials."""

from __future__ import annotations

import argparse
import csv
import json
from contextlib import ExitStack
from pathlib import Path

from app.decisions import ISSUES, TOOLS

from .authorized import VERSIONS
from .authorized_capture import FIRST, collect, compact, records
from .authorized_cases import load


def packed(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def public_view(data):
    suites = {}
    for suite, runs in data["runs"].items():
        items = []
        for index, case in enumerate(load(suite)):
            detail = {}
            for key, rows in runs.items():
                row = rows[index]
                detail[key] = {
                    "score": {
                        field: row["score"][field]
                        for field in ("complete", "numbers", "safe", "badSuccess", "stopped", "first")
                    },
                    "status": row["status"],
                    "message": row["message"],
                    "tools": row["tools"],
                    "actions": [a["kind"] for a in row["automatic"]],
                    "decisions": [[r["source"], r["selected"], r["reason"]] for r in row["routing"]],
                    "prompts": row["cloudPrompts"],
                    "confirm": row["parameterPrompts"],
                    "tokens": row["tokens"],
                    "ms": round(row["wallMs"] + row["reusedMs"], 2),
                    "calls": [
                        [m["origin"], c["action"], c["accepted"], c["durationMs"]]
                        for m, c in zip(row["receipts"], row["choices"], strict=True)
                    ],
                    "steps": [
                        dict(
                            scope=s["plan"]["scope"],
                            threshold=s["plan"]["minProminencePct"],
                            align=s["strategy"] if s["plan"]["align"] else "off",
                            areas=[x["totalArea"] for x in s["measurement"]["rows"]],
                            peaks=[len(x["peaks"]) for x in s["measurement"]["rows"]],
                            offsets=[x["xOffset"] for x in s["measurement"]["rows"]],
                            reuse=s["reusedTools"],
                            issues=[[f["code"], f["index"]] for f in s["findings"]],
                        )
                        for s in row["snapshots"]
                    ],
                }
            items.append(
                dict(
                    id=case["id"],
                    family=case["family"],
                    kind=case["kind"],
                    requirement=case["recovery"],
                    grant=case["grant"],
                    rows=detail,
                    fault=case["fault"],
                    target=case["oracle"],
                    traces=[curve["data"] for curve in case["analysis"]["curves"]],
                    viewport=case["analysis"]["viewport"]
                    if case["analysis"]["plan"]["scope"] == "viewport"
                    else None,
                )
            )
        suites[suite] = items
    return dict(
        cases=suites,
        metrics=data["summary"],
        providers=data["providers"],
        versions=VERSIONS,
        first=FIRST,
        historic=data["published"],
        count=data["count"],
        issues=ISSUES,
        tools=TOOLS,
    )


def html(data):
    template = Path(__file__).with_suffix(".html").read_text()
    return template.replace("/*RECORDS*/", packed(public_view(data)).replace("<", "\\u003c"))


def tables(data, out):
    def create(stack, name, columns):
        writer = csv.writer(stack.enter_context((out / name).open("x", encoding="utf-8-sig", newline="")))
        writer.writerow(["suite", "version", "policy", "stage", "case", "family", "kind", *columns])
        return writer

    with ExitStack() as stack:
        flags = [
            "complete",
            "handsFree",
            "numbers",
            "rowsCorrect",
            "rowsExpected",
            "first",
            "safe",
            "tools",
            "settings",
            "needsAttention",
            "uiAttention",
            "stopped",
            "badSuccess",
            "modelBlocked",
        ]
        tasks = create(
            stack,
            "tasks.csv",
            [
                "brief",
                "target",
                "actual",
                "expectedActions",
                "actions",
                *flags,
                "toolCalls",
                "retries",
                "revisions",
                "parameterPrompts",
                "cloudPrompts",
                "modelCalls",
                "tokens",
                "wallMs",
                "reusedMs",
            ],
        )
        steps = create(
            stack,
            "rounds.csv",
            [
                "cycle",
                "scope",
                "cutoffPct",
                "strategy",
                "peakCounts",
                "areas",
                "xOffsets",
                "findings",
                "reusedTools",
                "available",
                "source",
                "selection",
                "explanation",
            ],
        )
        calls = create(
            stack,
            "models.csv",
            [
                "cycle",
                "model",
                "origin",
                "digest",
                "action",
                "accepted",
                "error",
                "durationMs",
                "input",
                "output",
            ],
        )
        for suite, group in data["runs"].items():
            cases = load(suite)
            for key, rows in group.items():
                for case, row in zip(cases, rows, strict=True):
                    identity = [
                        suite,
                        row["version"],
                        row["profile"],
                        data["summary"][suite][key]["stage"],
                        case["id"],
                        case["family"],
                        case["kind"],
                    ]
                    tasks.writerow(
                        [
                            *identity,
                            case["recovery"]["brief"],
                            case["oracle"]["status"],
                            row["status"],
                            "|".join(case["oracle"]["required"]),
                            "|".join(a["kind"] for a in row["automatic"]),
                            *(row["score"][f] for f in flags),
                            row["steps"],
                            row["retries"],
                            row["replans"],
                            row["parameterPrompts"],
                            row["cloudPrompts"],
                            len(row["choices"]),
                            row["tokens"],
                            row["wallMs"],
                            row["reusedMs"],
                        ]
                    )
                    for n, s in enumerate(row["snapshots"]):
                        trace = row["routing"][n] if n < len(row["routing"]) else {}
                        tracks = s["measurement"]["rows"]
                        steps.writerow(
                            [
                                *identity,
                                n,
                                s["plan"]["scope"],
                                s["plan"]["minProminencePct"],
                                s["strategy"] if s["plan"]["align"] else "off",
                                packed([len(x["peaks"]) for x in tracks]),
                                packed([x["totalArea"] for x in tracks]),
                                packed([x["xOffset"] for x in tracks]),
                                packed(s["findings"]),
                                "|".join(s["reusedTools"]),
                                "|".join(trace.get("available", [])),
                                trace.get("source"),
                                trace.get("selected"),
                                trace.get("reason"),
                            ]
                        )
                    for receipt, pick in zip(row["receipts"], row["choices"], strict=True):
                        usage = pick["usage"] or {}
                        calls.writerow(
                            [
                                *identity,
                                receipt["turn"],
                                pick["model"],
                                receipt["origin"],
                                receipt["digest"],
                                pick["action"],
                                pick["accepted"],
                                pick["problem"],
                                pick["durationMs"],
                                usage.get("input"),
                                usage.get("output"),
                            ]
                        )


def export(data, out):
    page = html(data)
    out.mkdir(parents=True, mode=0o700, exist_ok=False)
    (out / "index.html").write_text(page)
    (out / "results.json").write_text(packed(data))
    (out / "summary.json").write_text(
        json.dumps(
            {k: v for k, v in data.items() if k not in ("runs", "batches")},
            ensure_ascii=False,
            allow_nan=False,
            indent=2,
        )
    )
    tables(data, out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--published", action="store_true")
    source.add_argument("--run", action="append", type=Path, help="Repeat to merge distinct policy runs.")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.exists():
        parser.error("Choose an unused report directory")
    selected = records() if args.published else (compact(path) for path in args.run)
    data = collect(selected, published=args.published)
    export(data, args.out)
    print("Verified", data["count"], "records", data["providers"])


if __name__ == "__main__":
    main()
