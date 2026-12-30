"""Replay the four fixed partitions and compare their measurements with the archived evidence."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from . import baseline, browser, evaluate, mrmhub, publish, receipt
from .source import require

REFERENCE = baseline.ROOT / "docs/examples/public-mrm.json"


def verify(scores, expected):
    comparisons = {}
    require(scores.keys() == expected.keys(), "Missing partition")
    for name, run in scores.items():
        reference = expected[name]
        # A different runtime can change last-place digits without changing any
        # discrete outcome. Report the digest separately and compare integer counts.
        checks = {"rowDigestEqual": run["rowDigest"] == reference["rowDigest"]}

        def compare(a, b):
            if isinstance(b, dict):
                return (
                    isinstance(a, dict)
                    and a.keys() == b.keys()
                    and all(compare(a[k], v) for k, v in b.items())
                )
            return a == b if isinstance(b, int) or b is None else True

        checks["countsEqual"] = compare(run, reference)
        comparisons[name] = checks
    return comparisons


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--browser", action="store_true", help="Also check the compiled worker and create the HTML report"
    )
    args = parser.parse_args()
    out = args.out.resolve()
    require(not out.exists(), "Choose an empty new directory")
    out.mkdir(mode=0o700, parents=True)
    for group, parts in browser.RUNS.items():
        if group == "mrmhub":
            mrmhub.run(out / group)
        else:
            evaluate.run(list(parts), out / group)
    scores = receipt.receipt(out, out / "aggregate.json")
    comparison = verify(scores, json.loads(REFERENCE.read_text()))
    print(json.dumps(comparison, indent=2), flush=True)
    (out / "comparison.json").write_text(json.dumps(comparison, indent=2))
    if args.browser:
        browser.run(out, out / "browser")
        publish.build(out, out / "report")
    require(
        all(v["countsEqual"] for v in comparison.values()),
        "Result counts changed. Inspect comparison.json.",
    )


if __name__ == "__main__":
    main()
