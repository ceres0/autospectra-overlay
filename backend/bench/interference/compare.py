"""Cross-check standard, the first locked detector, and its post-reveal revision."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from collections import Counter, defaultdict
from dataclasses import asdict
from pathlib import Path

import numpy as np

from ..mrm.baseline import ROOT
from ..mrm.source import digest, require, sha
from . import evaluate, last
from .corpus import validate_partitions
from .external import PANELS

FILES = (
    *evaluate.SOURCES,
    *(
        "src/engine/" + n
        for n in (
            "transferFeatures.ts",
            "closePeaks.ts",
            "broadPeaks.ts",
            "resolution.ts",
            "transfer.ts",
            "intervalOptions.ts",
            "mrm-drift.json",
            "mrm-window.json",
        )
    ),
    *(
        "backend/bench/interference/" + n
        for n in (
            "measure.mjs",
            "compare.py",
            "studies.py",
            "train.py",
            "eic.py",
            "external.py",
            "external.json",
            "last.py",
            "final-sources.json",
        )
    ),
)
ARMS = ("standard", "first", "drift", "windows", "second", "third", "combined")
WORKER = Path(__file__).with_name("measure.mjs")


def hashes():
    return {path: sha((ROOT / path).read_bytes()) for path in FILES}


def verify(lock, group):
    manifest = json.loads(lock.read_text())
    require(
        group in manifest["groups"] and hashes() == manifest["files"], "Code or benchmark version changed"
    )


def forecast(signals, classification=False):
    cmd = ["node", str(WORKER)] + (["--classify"] if classification else [])
    step = 5000 if classification else 128
    result = []
    for i in range(0, len(signals), step):
        source = [[r.x.tolist(), r.y.tolist(), r.center] for r in signals[i : i + step]]
        proc = subprocess.run(
            cmd,
            cwd=ROOT,
            text=True,
            input=json.dumps(source, allow_nan=False, separators=(",", ":")),
            capture_output=True,
            timeout=300,
            env={"PATH": os.environ["PATH"]},
        )
        require(proc.returncode == 0, "Local TypeScript measurement failed")
        batch = json.loads(proc.stdout)
        require(len(batch) == len(source), "Missing predictions")
        result.extend(batch)
    return result


def peak(r, arm):
    base = r["standard"]["peak"]
    if arm == "standard":
        return base
    first = r["first"].get("peak", base)
    if arm == "combined":
        return r["change"].get("peak", first)
    if arm == "third":
        return r.get("third", r["change"]).get("peak", base)
    second = r.get("second", r["change"])
    action = second["action"]
    active = (
        arm == "second"
        or (arm == "drift" and action == "expanded")
        or (arm == "windows" and action == "interval")
    )
    return second.get("peak", first) if active else first


def rows(cases, forecasts):
    for c, (standard, first, second, third, change) in zip(cases, forecasts, strict=True):
        row = {
            "id": c.identity,
            "sample": c.sample,
            "group": c.group,
            "target": c.target,
            "channel": c.transition,
            "center": c.signal.center,
            "label": asdict(c.label),
            "standard": standard,
            "first": first,
            "second": second,
            "third": third,
            "change": change,
        }
        row["arms"] = {arm: evaluate.grade(row["label"], peak(row, arm)) for arm in ARMS}
        yield row


def description(items):
    summary = {
        "records": len(items),
        "samples": len({(r["group"], r["sample"]) for r in items}),
        "targets": len({(r["group"], r["target"]) for r in items}),
        "actions": dict(Counter(r["change"]["action"] for r in items)),
        "scores": {key: evaluate.score([r["arms"][key] for r in items]) for key in ARMS},
        "pairs": {},
    }
    for key in ARMS[1:]:
        entries = [(r["arms"]["standard"], r["arms"][key]) for r in items]
        shared = [(old, new) for old, new in entries if old["status"] == new["status"] == "hit"]
        summary["pairs"][key] = {
            "common": len(shared),
            "before5": sum(evaluate.within(a) for a, _ in shared),
            "after5": sum(evaluate.within(b) for _, b in shared),
            "decisionGained": sum(not evaluate.correct(a) and evaluate.correct(b) for a, b in entries),
            "decisionLost": sum(evaluate.correct(a) and not evaluate.correct(b) for a, b in entries),
            "quantifiedGained": sum(not evaluate.within(a) and evaluate.within(b) for a, b in entries),
            "quantifiedLost": sum(evaluate.within(a) and not evaluate.within(b) for a, b in entries),
        }
    return summary


def by_target(items):
    # A run can contribute many correlated transitions. Show dependence on target identity.
    clusters = defaultdict(list)
    for row in items:
        clusters[(row["group"], row["target"])].append(row)
    table = {}
    for key in ["accuracy", "recall", "agreement5", "joint5"]:
        gaps = []
        for group in clusters.values():
            p, q = [
                evaluate.score([r["arms"][arm] for r in group])[key] for arm in ("standard", "combined")
            ]
            if p is not None and q is not None:
                gaps.append(q - p)
        table[key] = dict(
            comparable=len(gaps),
            improved=sum(v > 0 for v in gaps),
            declined=sum(v < 0 for v in gaps),
            equal=sum(v == 0 for v in gaps),
            meanDifference=float(np.mean(gaps)) if gaps else None,
        )
    return table


def cluster_ranges(items, seed=20261230, draws=2000):
    """Paired percentile ranges. Resample complete runs inside each document, not transitions."""
    clusters = defaultdict(lambda: defaultdict(lambda: np.zeros((2, 6), dtype=np.int64)))
    for r in items:
        for i, k in enumerate(("standard", "combined")):
            g = r["arms"][k]
            clusters[r["group"]][r["sample"]][i] += [
                1,
                int(r["label"]["positive"]),
                int(g["status"] == "hit"),
                int(g["status"] == "rejected"),
                int(evaluate.within(g)),
                int(g["status"] not in ("miss", "rejected")),
            ]
    if sum(len(r) for r in clusters.values()) < 5:
        return {}
    rng = np.random.default_rng(seed)
    totals = np.zeros((draws, 2, 6), dtype=np.int64)
    for block in clusters.values():
        counts = np.stack(list(block.values()))
        weights = rng.multinomial(len(block), np.ones(len(block)) / len(block), size=draws)
        totals += (weights @ counts.reshape(len(block), -1)).reshape(draws, 2, 6)
    records, pos, tp, tn, good, reported = totals.transpose((2, 0, 1))
    ranges = {}
    for key, num, den in [
        ("accuracy", tp + tn, np.where((pos > 0) & (pos < records), records, 0)),
        ("precision", tp, reported),
        ("recall", tp, pos),
        ("agreement5", good, tp),
        ("joint5", good, pos),
    ]:
        keep = (den > 0).all(axis=1)
        if keep.any():
            values = num[keep] / den[keep]
            delta = values[:, 1] - values[:, 0]
            ranges[key] = {
                "draws": len(delta),
                "low": float(np.quantile(delta, 0.025)),
                "high": float(np.quantile(delta, 0.975)),
            }
    return ranges


def summarize(items):
    summary = description(items)
    groups = defaultdict(list)
    for r in items:
        groups[r["group"]].append(r)
    summary["clusterRanges"] = cluster_ranges(items)
    summary["groups"] = {k: description(g) for k, g in groups.items()}
    summary["targetsSensitivity"] = by_target(items)
    summary["sensitivity"] = {
        k: {
            arm: evaluate.score([evaluate.grade(r["label"], peak(r, arm), rt, inside) for r in items])
            for arm in ("standard", "combined")
        }
        for k, rt, inside in [("timeOnly", 0.1, False), ("tight", 0.05, True), ("boundsOnly", None, True)]
        if k != "boundsOnly" or all(r["label"]["lo"] is not None for r in items if r["label"]["positive"])
    }
    return summary


def get_cases(part):
    if part in last.PANELS:
        return last.load(part)
    if part in PANELS:
        from . import studies

        return studies.load(part)
    return evaluate.get_cases(part)


def run(part, out, lock):
    require(not out.exists(), "Output directory must be new")
    verify(lock, part)
    if part in evaluate.PARTS:
        validate_partitions()
    cases, coverage = get_cases(part)
    raw = forecast([c.signal for c in cases])
    items = list(rows(cases, raw))
    require(len(items) == len({r["id"] for r in items}), "Duplicate measurement")
    out.mkdir(mode=0o700, parents=True)
    with (out / "rows.ndjson").open("x") as f:
        for r in items:
            print(json.dumps(r, allow_nan=False, separators=(",", ":")), file=f)
    report = {
        "part": part,
        "files": hashes(),
        "coverage": coverage,
        "rowsDigest": digest(items),
        "summary": summarize(items),
        "lock": sha(lock.read_bytes()),
    }
    (out / "summary.json").write_text(json.dumps(report, allow_nan=False, indent=2) + "\n")
    print(part, len(items), report["summary"]["actions"], flush=True)
    for name, x in report["summary"]["scores"].items():
        print(
            name,
            *[x[k] for k in ["positive", "negative", "tp", "tn", "within5", "agreement5", "joint5"]],
            flush=True,
        )
    return report


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument(
        "--part",
        choices=[
            *PANELS,
            *last.PANELS,
            *evaluate.PARTS,
            "fit",
            "previous",
            "hub",
            "supplement",
            "validation",
        ],
        required=True,
    )
    p.add_argument("--lock", type=Path, required=True)
    args = p.parse_args()
    run(args.part, args.out, args.lock)
