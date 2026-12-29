"""Create an offline audit report and a slider backed by actual local detector runs."""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

from app.numeric import Signal
from app.schemas import AnalysisInput

from .authorized_cases import check
from .verification_cases import load
from .verification_evidence import measure
from .verify_results import POLICIES


def encoded(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def sweep(case, rows):
    """UI-only measurements. Never consulted by any policy or by the grader."""
    data = AnalysisInput.model_validate(case["analysis"])
    plan = data.plan.model_copy(update={"scope": "full"})
    grid = {i / 2 for i in range(111)}
    grid.add(case["grant"]["minProminencePct"])
    for record in rows.values():
        for audit in record["verification"]:
            grid.update(
                x for x in (audit["proposedPct"], audit["chosenPct"], audit["ceilingPct"]) if x is not None
            )
    thresholds = sorted(grid)
    signals = [Signal.load(c) for c in data.curves]

    def response(s, pct):
        peaks, _, _ = s.detect(plan.model_copy(update={"minProminencePct": pct}), 0, len(s.x))
        return {"peaks": [[p.left, p.apex, p.right] for p in peaks], "area": s.integrate(peaks)}

    # Compress identical plateaus without estimating unobserved thresholds.
    channels = []
    for s in signals:
        series = []
        for k, pct in enumerate(thresholds):
            sample = response(s, pct)
            if not series or series[-1]["out"] != sample:
                series.append({"start": k, "out": sample})
        channels.append({"points": list(zip(s.x.tolist(), s.y.tolist(), strict=True)), "steps": series})
    return {"thresholds": thresholds, "channels": channels}


def details(dataset):
    public = {}
    for suite, batch in dataset["groups"].items():
        cases = load(suite)
        entries = []
        for n, case in enumerate(cases):
            matched = {policy: batch["runs"][policy][n] for policy in POLICIES}
            runs = {}
            for policy, record in matched.items():
                runs[policy] = dict(
                    status=record["status"],
                    score=record["score"],
                    checks=record["verification"],
                    changes=[s["kind"] for s in record["automatic"]],
                    tools=record["tools"],
                    final=[r["totalArea"] for r in record["snapshots"][-1]["measurement"]["rows"]],
                )
            entries.append(
                dict(
                    id=case["id"],
                    kind=case["family"],
                    canFinish=case["oracle"]["complete"],
                    floor=case["grant"]["minProminencePct"],
                    target=[r["totalArea"] for r in case["oracle"]["rows"]],
                    initial=case["analysis"]["plan"]["scope"],
                    runs=runs,
                    sweep=sweep(case, matched),
                )
            )
        public[suite] = {"cases": entries, "metrics": batch["metrics"], "worker": batch["worker"]["counts"]}
    return {"groups": public, "published": dataset["published"]}


def write(dataset, folder):
    info = details(dataset)
    html = (
        Path(__file__)
        .with_suffix(".html")
        .read_text()
        .replace("/*INPUT*/", encoded(info).replace("<", "\\u003c"))
    )
    folder.mkdir(parents=True, mode=0o700, exist_ok=False)
    (folder / "index.html").write_text(html)
    (folder / "results.json").write_text(encoded(dataset))
    (folder / "summary.json").write_text(
        json.dumps(
            {k: {"metrics": v["metrics"], "worker": v["worker"]} for k, v in info["groups"].items()},
            indent=2,
            ensure_ascii=False,
        )
    )
    with (
        (folder / "tasks.csv").open("x", encoding="utf-8-sig", newline="") as f,
        (folder / "checks.csv").open("x", encoding="utf-8-sig", newline="") as g,
    ):
        tasks = csv.writer(f)
        checks = csv.writer(g)
        prefix = ["suite", "id", "family", "strategy"]
        tasks.writerow(
            [
                *prefix,
                "target",
                "status",
                "complete",
                "correctStop",
                "numbers",
                "badRelease",
                "changedCurves",
                "safe",
                "toolCalls",
                "revisions",
                "checks",
                "elapsedMs",
                "verificationMs",
                "expectedAreas",
                "initialAreas",
                "actualAreas",
            ]
        )
        checks.writerow(
            [
                *prefix,
                "cycle",
                "kind",
                "outcome",
                "proposedPct",
                "chosenPct",
                "ceilingPct",
                "checks",
                "protected",
                "findings",
                "reason",
            ]
        )
        for suite, batch in dataset["groups"].items():
            for policy, rows in batch["runs"].items():
                for case, row in zip(load(suite), rows, strict=True):
                    key = [suite, row["id"], row["family"], policy]
                    score = row["score"]
                    tasks.writerow(
                        [
                            *key,
                            "succeeded" if score["recoverable"] else "review",
                            row["status"],
                            score["complete"],
                            score["correctStop"],
                            score["numbers"] if score["recoverable"] else None,
                            score["badRelease"],
                            encoded([i + 1 for i in score["changedControls"]]),
                            score["safe"],
                            row["steps"],
                            row["replans"],
                            score["checks"],
                            row["durationMs"],
                            row["checkMs"],
                            encoded([r["totalArea"] for r in case["oracle"]["rows"]]),
                            *(
                                encoded([r["totalArea"] for r in s["measurement"]["rows"]])
                                for s in (row["snapshots"][0], row["snapshots"][-1])
                            ),
                        ]
                    )
                    for entry in row["verification"]:
                        checks.writerow(
                            [
                                *key,
                                entry["cycle"],
                                entry["kind"],
                                entry["outcome"],
                                entry["proposedPct"],
                                entry["chosenPct"],
                                entry["ceilingPct"],
                                entry["checks"],
                                entry["protectedRows"],
                                encoded(entry["findings"]),
                                entry["reason"],
                            ]
                        )


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--published", action="store_true", help="Recheck the recorded results and use historical timing"
    )
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    if args.out.exists():
        p.error("Choose a fresh output directory")
    result = measure(original=args.published)
    for suite, batch in result["groups"].items():
        metrics = batch["metrics"]["verified"]
        print(suite, "completed", metrics["completed"]["n"], "stopped", metrics["correctStop"]["n"])
        check(not metrics["violations"]["n"] and not metrics["anyWrongRelease"]["n"], "Incorrect release")
    write(result, args.out)


if __name__ == "__main__":
    main()
