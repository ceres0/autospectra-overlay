"""Reproduce the frozen study panels and build an offline audit. No model credentials or services."""

from __future__ import annotations

import argparse
from pathlib import Path

from ..interference import assurance, last
from ..mrm.source import require
from . import (
    casebook,
    diagnose,
    downloads,
    policy,
    reconcile,
    reference,
    release,
    report,
    review,
    run,
    sampling,
    source,
)


def study(out, stage):
    """Measure independently, then apply the archived versions to identical observations."""
    run.run(stage, out / "frozen")
    reference.measure(stage, out / "frozen", out / "profiles")
    policy.measure(stage, out / "profiles", out / "guarded")
    release.measure(stage, out / "guarded", out / "release")
    review.measure(stage, out / "release", out / "review")
    reconcile.verify_chain(out, stage)
    _, rows = assurance.read_group(out / "review", stage)
    result = {arm: sampling.sensitivity(rows, arm) for arm in ("E", "F", "G", "J", "K", "L")}
    run.save(out / "review" / stage / "sampling.json", result)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, required=True, help="New directory outside tracked source")
    p.add_argument("--download", action="store_true", help="Fetch only missing, pinned public files")
    args = p.parse_args()
    review.verify()
    require(not args.out.exists(), "Use a new output path to preserve previous evidence")
    history = []
    for key in last.FILES:
        if key.startswith("lipid"):
            history.append((last.fetch if args.download else last.verified)(key))
    for name in source.INDEX:
        (downloads.acquire if args.download else source.verified)(name)
    source.disjoint(prior=history)
    for stage in report.FIRST:
        study(args.out, stage)
    diagnose.audit(args.out / "frozen")
    casebook.render(*(args.out / k for k in report.ROUNDS))
    report.local_decisions(args.out, args.out / "decisions.csv")
    print("Summary", report.export(args.out, args.out / "summary.json"))


if __name__ == "__main__":
    main()
