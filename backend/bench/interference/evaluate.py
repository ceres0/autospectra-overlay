"""Run paired, isolated measurement first. Only then score vs. the source-specific references."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import time
from collections import Counter, defaultdict
from dataclasses import asdict
from pathlib import Path

from ..mrm import corpus as legacy
from ..mrm import mrmhub
from ..mrm.baseline import ROOT
from ..mrm.metrics import quantile, ratio
from ..mrm.source import digest, require, sha
from .corpus import PARTS, Case, Reference, load, validate_partitions

ARMS = ("standard", "reselect", "narrow", "combined")
SOURCES = [
    "src/engine/interference.ts",
    "src/engine/targeted.ts",
    "src/engine/peaks.ts",
    "src/engine/mrm-trees.json",
    "backend/bench/interference/skyline.py",
    "backend/bench/interference/sources.json",
    "backend/bench/interference/corpus.py",
    "backend/bench/interference/evaluate.py",
    "backend/bench/mrm/metrics.py",
    "backend/bench/mrm/mrmhub.py",
    "backend/bench/mrm/corpus.py",
]
JS = """
import {readFileSync} from 'node:fs'
import {candidates,selectTarget} from './src/engine/targeted.ts'
import {assessInterference} from './src/engine/interference.ts'
const m=JSON.parse(readFileSync('src/engine/mrm-trees.json','utf8'))
const rows=JSON.parse(readFileSync(0,'utf8'))
const output=rows.map(([times,y,center])=>{
  const points=times.map((t,i)=>[t,y[i]]);
  const std=selectTarget(candidates(points,center),m);
  const next=assessInterference(points,center,std);
  return [std,next]
});
process.stdout.write(JSON.stringify(output))
"""


def hashes():
    return {path: sha((ROOT / path).read_bytes()) for path in SOURCES}


def forecast(signals):
    result = []
    for start in range(0, len(signals), 128):
        values = [[s.x.tolist(), s.y.tolist(), s.center] for s in signals[start : start + 128]]
        reply = subprocess.run(
            ["node", "--input-type=module", "-e", JS],
            cwd=ROOT,
            text=True,
            input=json.dumps(values, allow_nan=False),
            capture_output=True,
            env={"PATH": os.environ["PATH"]},
            timeout=150,
        )
        require(reply.returncode == 0, "Failed to evaluate offline measurements")
        block = json.loads(reply.stdout)
        require(len(block) == len(values), "Incomplete measurement")
        result.extend(block)
    return result


def old_cases(part):
    if part == "hub":
        subset, audit = mrmhub.load()
        rows = [
            Case(
                "hub",
                c.injection,
                c.target,
                1,
                c.signal,
                Reference(True, c.rt, None, None, c.area, "masshunter"),
            )
            for c in subset
            if c.panel == "analyte" and c.manual
        ]
        return rows, audit
    rows = []
    audits = {}
    for p in ["test", "external"] if part == "previous" else [part]:
        raw, audits[p] = legacy.load(p)
        for e in raw:
            t = e.truth
            label = Reference(t.positive, t.rt, t.left, t.right, t.area, "automrm")
            rows.append(Case(e.method, e.injection, e.target, 1, e.signal, label))
    return rows, audits


def get_cases(part):
    if part in PARTS:
        return load(part)
    return old_cases(part)


def arm_peak(record, arm):
    step = record["change"]["action"]
    enabled = (
        arm == "combined"
        or (arm == "narrow" and step == "split")
        or (arm == "reselect" and step in ("recover", "replace"))
    )
    return (
        record["change"].get("peak", record["standard"]["peak"]) if enabled else record["standard"]["peak"]
    )


def grade(label, peak, time_limit=0.1, check_bounds=True):
    if not label["positive"]:
        return {"status": "spurious" if peak else "rejected"}
    if not peak:
        return {"status": "miss"}
    t = peak["rt"]
    if (time_limit is not None and abs(t - label["rt"]) > time_limit + 1e-12) or (
        check_bounds and label["lo"] is not None and not label["lo"] < t < label["hi"]
    ):
        return {"status": "wrong"}
    err = (peak["integral"]["area"] / label["area"] - 1) * 100
    return {"status": "hit", "signedPct": err, "absolutePct": abs(err)}


def measurements(cases, output):
    for case, (std, change) in zip(cases, output, strict=True):
        record = {
            "id": case.identity,
            "group": case.group,
            "sample": case.sample,
            "target": case.target,
            "channel": case.transition,
            "center": case.signal.center,
            "label": asdict(case.label),
            "standard": std,
            "change": change,
        }
        record["arms"] = {k: grade(record["label"], arm_peak(record, k)) for k in ARMS}
        yield record


def correct(entry):
    return entry["status"] in ("hit", "rejected")


def within(entry, tol=5):
    return entry["status"] == "hit" and entry["absolutePct"] <= tol + 1e-10


def score(grades):
    counts = Counter(e["status"] for e in grades)
    tp, tn = counts["hit"], counts["rejected"]
    pos = tp + counts["wrong"] + counts["miss"]
    neg = tn + counts["spurious"]
    reports = tp + counts["wrong"] + counts["spurious"]
    err = [e["absolutePct"] for e in grades if e["status"] == "hit"]
    result = {
        "n": len(grades),
        "positive": pos,
        "negative": neg,
        "reported": reports,
        "tp": tp,
        "tn": tn,
        "spurious": counts["spurious"],
        "wrong": counts["wrong"],
        "miss": counts["miss"],
        "accuracy": ratio(tp + tn, len(grades)) if pos and neg else None,
        "precision": ratio(tp, reports),
        "recall": ratio(tp, pos),
        "f1": ratio(2 * tp, reports + pos),
        "fpr": ratio(counts["spurious"], neg),
        "medianAPE": quantile(err, 0.5),
        "p90APE": quantile(err, 0.9),
        "above5": sum(g.get("signedPct", 0) > 5 + 1e-10 for g in grades),
        "below5": sum(g.get("signedPct", 0) < -5 - 1e-10 for g in grades),
    }
    for tolerance in (5, 10, 20):
        good = sum(within(g, tolerance) for g in grades)
        result.update(
            {
                f"within{tolerance}": good,
                f"agreement{tolerance}": ratio(good, tp),
                f"joint{tolerance}": ratio(good, pos),
            }
        )
    return result


def paired(rows):
    result = {}
    for key in ARMS[1:]:
        pairs = [(r["arms"]["standard"], r["arms"][key]) for r in rows]
        common = [(a, b) for a, b in pairs if a["status"] == b["status"] == "hit"]
        result[key] = dict(
            correctGained=sum(not correct(a) and correct(b) for a, b in pairs),
            correctLost=sum(correct(a) and not correct(b) for a, b in pairs),
            quantifiedGained=sum(not within(a) and within(b) for a, b in pairs),
            quantifiedLost=sum(within(a) and not within(b) for a, b in pairs),
            shared=len(common),
            old5=sum(within(a) for a, b in common),
            new5=sum(within(b) for a, b in common),
        )
    return result


def describe(rows):
    return dict(
        samples=len({(r["group"], r["sample"]) for r in rows}),
        targets=len({(r["group"], r["target"]) for r in rows}),
        actions=dict(Counter(r["change"]["action"] for r in rows)),
        scores={key: score([r["arms"][key] for r in rows]) for key in ARMS},
        paired=paired(rows),
    )


def details(rows):
    report = describe(rows)
    groups = defaultdict(list)
    for row in rows:
        groups[row["group"]].append(row)
    report["groups"] = {k: describe(values) for k, values in groups.items()}
    report["sensitivity"] = {
        k: {
            arm: score([grade(r["label"], arm_peak(r, arm), rt, inside) for r in rows])
            for arm in ["standard", "combined"]
        }
        for k, rt, inside in [("timeOnly", 0.1, False), ("boundsOnly", None, True), ("tight", 0.05, True)]
        if k != "boundsOnly"
        or all(not r["label"]["positive"] or r["label"]["lo"] is not None for r in rows)
    }
    return report


def run(part, out, lock=None):
    require(not out.exists(), "Output directory must be new")
    if lock is not None:
        spec = json.loads(lock.read_text())
        require(
            part in spec["groups"] and hashes() == spec["files"], "Unlocked group or source code change"
        )
    if part in PARTS:
        validate_partitions()
    start = time.perf_counter()
    cases, coverage = get_cases(part)
    predictions = forecast([r.signal for r in cases])
    rows = list(measurements(cases, predictions))
    require(len(rows) == len({r["id"] for r in rows}) > 0, "Duplicate or empty measurement set")
    out.mkdir(mode=0o700, parents=True)
    with (out / "rows.ndjson").open("x") as f:
        for row in rows:
            print(json.dumps(row, allow_nan=False), file=f)
    report = {
        "part": part,
        "files": hashes(),
        "coverage": coverage,
        "rowsDigest": digest(rows),
        "summary": details(rows),
        "lock": sha(lock.read_bytes()) if lock is not None else None,
    }
    (out / "summary.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    print(part, "n", len(rows), "seconds", round(time.perf_counter() - start, 1), flush=True)
    for name, x in report["summary"]["scores"].items():
        print(
            name,
            *[x[k] for k in ["positive", "negative", "tp", "tn", "within5", "agreement5", "joint5"]],
            flush=True,
        )
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--part", choices=[*PARTS, "hub", "validation", "previous", "supplement", "fit"], required=True
    )
    parser.add_argument("--lock", type=Path)
    args = parser.parse_args()
    run(args.part, args.out, args.lock)
