"""Reconstruct cohorts and compare each historical column without replacing its first scores."""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
from collections import defaultdict
from pathlib import Path

from ..mrm.baseline import ROOT
from ..mrm.source import digest, require, sha
from . import compare, evaluate

LOCK = Path(__file__).with_name("lock-final.json")
OLD = ("hub", "validation", "previous", "supplement", "fit")
EPOCHS = {
    "primary": "first",
    "quality": "first",
    "transfer": "second",
    "korea": "third",
    "isas": "third",
    "fleury": "third",
    "lipid": "combined",
    "food": "combined",
    "assay": "combined",
}
LAST = ("lipid", "food", "assay")


def read_group(base, name):
    folder = base / name
    meta = json.loads((folder / "summary.json").read_text())
    records = [json.loads(line) for line in (folder / "rows.ndjson").read_text().splitlines()]
    require(digest(records) == meta["rowsDigest"], "Changed evidence " + name)
    return meta, records


def physical(signal, p):
    if p is None:
        return
    w = p["integral"]
    left, right, apex = w["left"], w["right"], p["apex"]
    require(0 <= left < apex < right < len(signal.x), "Invalid geometry")
    require(
        [w["start"], p["rt"], w["end"]] == [signal.x[left], signal.x[apex], signal.x[right]],
        "Invalid times",
    )
    x, y = signal.x, signal.y
    area = 0.0
    previous = max(0.0, y[left] - w["leftY"])
    for j in range(left + 1, right + 1):
        level = w["leftY"] + (w["rightY"] - w["leftY"]) * ((x[j] - x[left]) / (x[right] - x[left]))
        value = max(0.0, y[j] - level)
        area += (value + previous) * 30 * (x[j] - x[j - 1])
        previous = value
    require(math.isclose(area, w["area"], abs_tol=1e-8, rel_tol=1e-10), "Inconsistent integral")


def verify_replay(frozen, release, arm):
    require(len(frozen) == len(release), "Changed cohort")
    for before, after in zip(frozen, release, strict=True):
        require(
            all(
                before[k] == after[k]
                for k in ("id", "sample", "target", "channel", "center", "label", "standard")
            ),
            "Baseline or cohort changed",
        )
        require(
            before["change"] == after[arm if arm != "combined" else "change"], "Frozen proposal mismatch"
        )
        require(before["arms"]["combined"] == after["arms"][arm], "Frozen grade mismatch")


def compare_values(expected, actual):
    if isinstance(expected, dict):
        require(isinstance(actual, dict) and set(expected) == set(actual), "Changed output fields")
        for k, v in expected.items():
            compare_values(v, actual[k])
    elif isinstance(expected, list):
        require(isinstance(actual, list) and len(expected) == len(actual), "Changed output length")
        for a, b in zip(expected, actual, strict=True):
            compare_values(a, b)
    elif isinstance(expected, float):
        require(math.isclose(expected, actual, rel_tol=1e-10, abs_tol=1e-12), "Browser numeric mismatch")
    else:
        require(expected == actual, "Browser categorical mismatch")


def replay_worker(cases, records):
    groups = defaultdict(list)
    for c, r in zip(cases, records, strict=True):
        groups[c.signal.center].append((c, r))
    jobs = []
    expected = []
    for center, group in groups.items():
        for k in range(0, len(group), 40):
            chunk = group[k : k + 40]
            jobs.append(
                json.dumps(
                    {
                        "unit": "min",
                        "center": center,
                        "checkInterference": True,
                        "signals": [list(zip(c.signal.x, c.signal.y, strict=True)) for c, r in chunk],
                    },
                    allow_nan=False,
                    separators=(",", ":"),
                )
            )
            expected.append(chunk)
    proc = subprocess.run(
        ["node", "scripts/mrm-worker.mjs"],
        input="\n".join(jobs) + "\n",
        env={"PATH": os.environ["PATH"], "HOME": str(Path.home())},
        text=True,
        capture_output=True,
        cwd=ROOT,
        timeout=600,
    )
    if proc.returncode:
        raise RuntimeError(proc.stderr[-600:])
    head, *out = proc.stdout.splitlines()
    meta = json.loads(head)
    diff = 0
    for chunk, reply in zip(expected, out, strict=True):
        report = json.loads(reply)
        require(
            report["comparison"]["version"] == "D" and report["areaUnit"] == "response*s",
            "Wrong browser mode",
        )
        for (_, r), value in zip(chunk, report["rows"], strict=True):
            compare_values(r["standard"], value["result"])
            compare_values(r["change"], value["proposal"])
            if "peak" in r["change"]:
                got = value["proposal"]["peak"]["integral"]["area"]
                diff = max(diff, abs(got / r["change"]["peak"]["integral"]["area"] - 1))
    return {**meta, "n": len(records), "maxRelativeDifference": diff}


def campaign(base, out, check_browser=False, frozen=None):
    require(not out.exists(), "Choose an unused directory")
    out.mkdir(mode=0o700, parents=True)
    receipts = {}
    pooled = []
    for part in [*EPOCHS, *OLD]:
        folder = base / part
        if not folder.exists():
            compare.run(part, folder, LOCK)
        meta, entries = read_group(base, part)
        require(
            meta["files"] == compare.hashes() and meta["lock"] == sha(LOCK.read_bytes()),
            "Incorrect run version",
        )
        if part in LAST:
            pooled.extend(entries)
        if part in EPOCHS and frozen:
            _, before = read_group(frozen, part)
            verify_replay(before, entries, EPOCHS[part])
        cases, counts = compare.get_cases(part)
        require(counts == meta["coverage"], "Recreated cohort mismatch")
        for c, r in zip(cases, entries, strict=True):
            require(c.identity == r["id"], "Mismatched records")
            physical(c.signal, r["standard"]["peak"])
            physical(c.signal, r["change"].get("peak"))
            for k in compare.ARMS:
                require(evaluate.grade(r["label"], compare.peak(r, k)) == r["arms"][k], "Scoring mismatch")
        receipts[part] = {"records": len(entries), "rowsDigest": meta["rowsDigest"]}
        if check_browser:
            receipts[part]["browser"] = replay_worker(cases, entries)
        print("Verified", part, len(entries), flush=True)
        (out / (part + ".json")).write_text(json.dumps(receipts[part], indent=2))
    (out / "pooled.json").write_text(json.dumps(compare.summarize(pooled), indent=2, allow_nan=False))
    (out / "verified.json").write_text(json.dumps(receipts, indent=2))
    return receipts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--frozen", type=Path)
    parser.add_argument("--browser", action="store_true")
    args = parser.parse_args()
    campaign(args.base, args.out, args.browser, args.frozen)
