"""Release policy K and evidence ablations. Does not recompute or retune D..J."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from ..interference import assurance
from ..mrm.baseline import ROOT
from ..mrm.source import digest, require, sha
from . import metrics, policy, run, source

HOME = Path(__file__).parent
LOCK = HOME / "lock-k.json"
ARMS = ("K0", "KC", "KR", "K")


def manifest():
    paths = [HOME / "release.py", HOME / "release.mjs", ROOT / "src/engine/reportability.ts"]
    return dict(
        active="K",
        inputs="J",
        files={
            **policy.manifest()["files"],
            **{p.relative_to(ROOT).as_posix(): sha(p.read_bytes()) for p in paths},
        },
    )


def verify():
    run.verify()
    policy.verify()
    require(json.loads(LOCK.read_text()) == manifest(), "Changed release policy")


def measure(stage, base, dest):
    verify()
    parent, rows = assurance.read_group(base, stage)
    if stage == "reserve":
        require(parent["lock"] == digest(policy.manifest()), "Wrong version on new cases")
    project(
        stage,
        dest,
        rows,
        parent,
        script="release.mjs",
        versions=ARMS,
        check=verify,
        lock=digest(manifest()),
    )


def project(stage, dest, rows, parent, *, script, versions, check, lock):
    folder = dest / stage
    folder.mkdir(exist_ok=False, parents=True)
    forecasts = policy.advice(rows, script=script, arms=versions)
    new = list(policy.combine(rows, forecasts, versions=versions))
    check()
    run.write_rows(folder / "rows.ndjson", new)
    meta = dict(
        stage=stage,
        parent=parent["rowsDigest"],
        parentLock=parent["lock"],
        lock=lock,
        rowsDigest=digest(new),
        results={arm: metrics.summaries(new, arm) for arm in versions},
    )
    run.save(folder / "summary.json", meta)
    for name in versions:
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
