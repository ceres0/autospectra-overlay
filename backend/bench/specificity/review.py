"""Final quality-protected policy, compared with the very same D measurements."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from ..interference import assurance
from ..mrm.baseline import ROOT
from ..mrm.source import digest, require, sha
from . import release, source

HOME = Path(__file__).parent
LOCK = HOME / "lock-l.json"
ARMS = ("L0", "LC", "LR", "L")


def manifest():
    paths = [HOME / "review.py", HOME / "review.mjs", ROOT / "src/engine/weakPeakReview.ts"]
    return dict(
        active="L",
        inputs="K",
        files={
            **release.manifest()["files"],
            **{p.relative_to(ROOT).as_posix(): sha(p.read_bytes()) for p in paths},
        },
    )


def verify():
    release.verify()
    require(json.loads(LOCK.read_text()) == manifest(), "Changed review policy")


def measure(stage, base, dest):
    verify()
    parent, rows = assurance.read_group(base, stage)
    if stage == "final":
        require(parent["lock"] == digest(release.manifest()), "Unexpected final inputs")
    release.project(
        stage, dest, rows, parent, script="review.mjs", versions=ARMS, check=verify, lock=digest(manifest())
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("lipid", *source.PHASES))
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    a = parser.parse_args()
    measure(a.stage, a.base, a.out)
