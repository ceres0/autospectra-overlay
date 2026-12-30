"""Protected policy transfer. Only previously computed, label-free evidence goes into policy."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from pathlib import Path

from ..interference import assurance, evaluate
from ..mrm.baseline import ROOT
from ..mrm.source import digest, require, sha
from . import metrics, reference, run, source

HOME = Path(__file__).parent
LOCK = HOME / "lock-j.json"
ARMS = ("H", "I", "HG", "J")


def manifest():
    paths = [HOME / "policy.py", HOME / "policy.mjs", ROOT / "src/engine/noisePolicy.ts"]
    return dict(
        active="J",
        inputs="G",
        files={
            **reference.manifest()["files"],
            **{p.relative_to(ROOT).as_posix(): sha(p.read_bytes()) for p in paths},
        },
    )


def verify():
    reference.verify()
    require(json.loads(LOCK.read_text()) == manifest(), "Changed protection policy")


def advice(rows, *, script="policy.mjs", arms=ARMS):
    inputs = [[r["checks"]["E"], r["checks"]["F"]["peers"], r["profile"]] for r in rows]
    proc = subprocess.run(
        ["node", str(HOME / script)],
        cwd=ROOT,
        text=True,
        capture_output=True,
        timeout=300,
        env={"PATH": os.environ["PATH"]},
        input=json.dumps(inputs, allow_nan=False, separators=(",", ":")),
    )
    require(proc.returncode == 0, "Policy failed")
    answers = json.loads(proc.stdout)
    require(len(answers) == len(rows) and all(tuple(r) == arms for r in answers), "Unpaired decision")
    return answers


def combine(rows, answers, *, versions=ARMS):
    for row, decisions in zip(rows, answers, strict=True):
        checks = {**row["checks"], **decisions}
        arms = {**row["arms"]}
        for arm in versions:
            veto = checks[arm]["decision"] == "suppress"
            arms[arm] = evaluate.grade(row["label"], None if veto else row["peak"])
        yield {**row, "arms": arms, "checks": checks}


def measure(stage, base, dest):
    verify()
    parent, rows = assurance.read_group(base, stage)
    if stage in ("transfer", "reserve"):
        require(
            parent["lock"] == digest(reference.manifest()) and parent["parentLock"] == run.verify(stage),
            "Transfer version mismatch",
        )
    folder = dest / stage
    folder.mkdir(exist_ok=False, parents=True)
    forecasts = advice(rows)
    new = list(combine(rows, forecasts))
    verify()
    run.write_rows(folder / "rows.ndjson", new)
    meta = dict(
        stage=stage,
        parent=parent["rowsDigest"],
        parentLock=parent["lock"],
        lock=digest(manifest()),
        rowsDigest=digest(new),
        results={arm: metrics.summaries(new, arm) for arm in ARMS},
    )
    run.save(folder / "summary.json", meta)
    for name in ARMS:
        for part in ("balanced", "natural"):
            a = meta["results"][name][part]
            print(
                stage,
                name,
                part,
                a["moves"]["avoidedFP"],
                a["moves"]["lost"],
                a["criteria"]["withWeak"],
                flush=True,
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("lipid", *source.PHASES))
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    a = parser.parse_args()
    measure(a.stage, a.base, a.out)
