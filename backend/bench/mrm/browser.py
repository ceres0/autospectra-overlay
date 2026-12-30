"""Verify measurements against the actual offline release Worker, without sending labels to it."""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
from collections import defaultdict
from pathlib import Path

from . import baseline, corpus, mrmhub
from .source import digest, require

RUNS = {
    "independent": ("test", "external"),
    "mrmhub": (),
    "supplement": ("supplement",),
    "validation": ("validation",),
}


def read_run(base, name):
    summary = json.loads((base / name / "summary.json").read_text())
    rows = [json.loads(s) for s in (base / name / "cases.ndjson").read_text().splitlines()]
    require(summary["meta"]["rowDigest"] == digest(rows), "Record integrity error")
    return summary, rows


def inputs(name, rows):
    if name == "mrmhub":
        cases = mrmhub.load()[0]
    else:
        cases = [c for split in RUNS[name] for c in corpus.load(split)[0]]
    for c, r in zip(cases, rows, strict=True):
        require(
            c.injection == r["injection"]
            and c.trace == r["channel"]
            and c.target == r["target"]
            and c.signal.center == r["center"],
            "Incorrect signal order",
        )
        yield c.signal


def replay(groups):
    jobs = []
    for center, values in groups.items():
        jobs.append(
            json.dumps(
                {
                    "unit": "min",
                    "center": center,
                    "signals": [list(zip(s.x, s.y, strict=True)) for _, s in values],
                },
                separators=(",", ":"),
                allow_nan=False,
            )
        )
    run = subprocess.run(
        ["node", "scripts/mrm-worker.mjs"],
        cwd=baseline.ROOT,
        env={"PATH": os.environ["PATH"], "HOME": str(Path.home())},
        input="\n".join(jobs) + "\n",
        capture_output=True,
        text=True,
        timeout=300,
    )
    if run.returncode:
        raise RuntimeError(run.stderr[-900:])
    meta, *lines = run.stdout.splitlines()
    results = {}
    for line, (center, values) in zip(lines, groups.items(), strict=True):
        report = json.loads(line)
        require(report["expectedMinutes"] == center and report["areaUnit"] == "response*s", "Wrong minutes")
        for measurement, (identity, s) in zip(report["rows"], values, strict=True):
            require("problem" not in measurement and measurement["points"] == len(s.x), "Worker failed")
            results[identity] = measurement
    return json.loads(meta), results


def same(value, reference):
    return math.isclose(value, reference, rel_tol=1e-10, abs_tol=1e-12)


def verify(r, entry):
    refined = r["predictions"]["refined"]
    advised = r["predictions"]["advised"]
    screen = r["predictions"]["screen"]
    actual = entry["result"]
    peak = actual["peak"]
    check = advised["rt"] is None and screen["rt"] is not None
    require((peak is None) == (refined["rt"] is None), "Detection mismatch")
    require(
        (advised["rt"] is not None) == actual.get("quality", {}).get("recommend", False), "Advice mismatch"
    )
    require(
        actual.get("warnings", []) == (r.get("modelWarnings", refined.get("warnings")) or []),
        "Flag mismatch",
    )
    require(check == bool(entry.get("secondLook")), "Second look mismatch")
    if check:
        proxy = refined if refined["rt"] == screen["rt"] else screen
        review = entry["secondLook"]
        require(
            same(review["rt"], proxy["rt"]) and same(review["integral"]["area"], proxy["area"]),
            "Rule changed",
        )
    error = 0.0
    if peak is not None:
        integral = peak["integral"]
        require(same(peak["rt"], refined["rt"]), "RT mismatch")
        require(
            all(same(integral[k], refined[k]) for k in ("area", "start", "end")), "Bounds or area mismatch"
        )
        error = abs(integral["area"] - refined["area"]) / refined["area"]
    return error, {"id": r["id"], "queued": check, "priority": entry.get("priority")}


def run(base, out):
    require(not out.exists(), "Use a new folder")
    groups = defaultdict(list)
    all_rows = {}
    for name in RUNS:
        _, rows = read_run(base, name)
        all_rows[name] = rows
        for row, s in zip(rows, inputs(name, rows), strict=True):
            groups[s.center].append((row["id"], s))
    expected_count = sum(map(len, all_rows.values()))
    meta, reports = replay(groups)
    require(len(reports) == expected_count, "Unexpected duplicates")
    out.mkdir(mode=0o700, parents=True)
    meta["records"] = expected_count
    meta["checks"] = {}
    for name, rows in all_rows.items():
        max_error = 0.0
        info = []
        for r in rows:
            diff, evidence = verify(r, reports[r["id"]])
            max_error = max(diff, max_error)
            info.append(evidence)
        meta["checks"][name] = {
            "verified": len(rows),
            "maxRelativeDifference": max_error,
            "digest": digest(info),
        }
        with (out / (name + ".ndjson")).open("x") as f:
            for row in info:
                print(json.dumps(row, allow_nan=False), file=f)
    (out / "summary.json").write_text(json.dumps(meta, indent=2))
    return meta


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    print(run(args.base, args.out))
