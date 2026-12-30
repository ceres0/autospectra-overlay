"""Regenerate the fixed public measurements, historic model projections and local report."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from ..mrm.baseline import ROOT
from ..mrm.mrmhub import ROOT as HUB
from ..mrm.mrmhub import fetch as fetch_hub
from ..mrm.source import DEFAULT as AUTOMRM
from ..mrm.source import fetch as fetch_automrm
from ..mrm.source import require
from . import assurance, diagnose, eic, external, last, report, skyline


def acquire(classification):
    fetch_hub(HUB)
    fetch_automrm(AUTOMRM)
    skyline.fetch(skyline.DEFAULT)
    for key, value in external.FILES.items():
        if classification or "member" not in value:
            external.fetch(key)
    for key in last.FILES:
        last.fetch(key)


def verify_results(result):
    standard = json.loads((ROOT / "docs/examples/interference.json").read_text())
    checks = {}
    for name, actual in result["reports"].items():
        expected = standard["reports"][name]
        keys = ("n", "positive", "negative", "tp", "tn", "wrong", "miss", "spurious", "within5")
        equal = all(
            expected["releaseReplay"][arm][metric] == outcome[metric]
            for arm, outcome in actual["releaseReplay"].items()
            for metric in keys
        )
        checks[name] = {
            "counts": equal,
            "paired": actual["paired"] == expected["paired"],
            "digest": actual.get("digest") == expected.get("digest"),
        }
    checks["plots"] = {"records": result["diagnosis"]["all"] == standard["diagnosis"]["all"]}
    if "classification" in result:
        first, other = result["classification"], standard["classification"]
        checks["classification"] = {
            "counts": first["originalConvention"] == other["originalConvention"],
            "digest": first["sourceDigest"] == other["sourceDigest"],
        }
    return checks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--download", action="store_true", help="Explicitly fetch the pinned public materials"
    )
    parser.add_argument("--browser", action="store_true", help="Check the built Worker in offline Chromium")
    parser.add_argument(
        "--classification", action="store_true", help="Include the separate 255,000 EIC sensitivity audit"
    )
    parser.add_argument(
        "--frozen", type=Path, help="Optionally cross-check the local sealed first-run files"
    )
    args = parser.parse_args()
    out = args.out.resolve()
    require(not out.exists(), "Select a new directory")
    if args.download:
        acquire(args.classification)
    out.mkdir(mode=0o700, parents=True)
    diagnose.run(out / "audit")
    assurance.campaign(out / "release", out / "verification", args.browser, args.frozen)
    classification = None
    if args.classification:
        classification = out / "classification"
        eic.run(classification, assurance.LOCK)
    results = report.build(
        out / "release",
        out / "audit",
        out / "report",
        classification=classification,
        worker=out / "verification",
    )
    checks = verify_results(results)
    (out / "checks.json").write_text(json.dumps(checks, indent=2) + "\n")
    print(json.dumps(checks, indent=2))
    require(
        all(value for props in checks.values() for key, value in props.items() if key != "digest"),
        "Counts changed. Inspect checks.json. Digests are reported separately for last-place rounding.",
    )


if __name__ == "__main__":
    main()
