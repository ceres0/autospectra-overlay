"""Make a small public, aggregate-only result. Never include sample names or per-injection labels."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from . import browser, publish
from .source import require

FIELDS = (
    "total",
    "positive",
    "negative",
    "reported",
    "tp",
    "tn",
    "wrongPeak",
    "wrong",
    "miss",
    "spurious",
    "accuracy",
    "localization",
    "recall",
    "precision",
    "f1",
    "areaCompared",
    "within5",
    "agreement5",
    "joint5",
    "within10",
    "agreement10",
    "within20",
    "agreement20",
    "medianAPE",
    "p90APE",
)


def compact(m):
    return {k: m[k] for k in FIELDS if k in m}


def summary(run, rows, hub):
    source = run["summary"]
    result = {
        "records": len(rows),
        "rowDigest": run["meta"]["rowDigest"],
        "coverage": run["meta"]["coverage"],
        "targetSensitivity": publish.blockwise(rows, hub),
    }
    if hub:
        result["groups"] = {
            name: {
                part: {k: compact(v) for k, v in detail[part].items()}
                for part in ["manual", "manualCommon", "manualNonblank", "manualNoOverride", "other", "all"]
            }
            for name, detail in source.items()
        }
    else:

        def targets(section):
            return {
                k: {"quant": compact(v), "manual": compact(v["manual"])}
                for k, v in section["targets"].items()
            }

        result["raw"] = source["raw"]
        result["all"] = targets(source)
        result["groups"] = {k: targets(s) for k, s in source["methods"].items()}
        result["manualPairs"] = publish.human_comparison(rows)
        result["annotationStatus"] = source["annotations"]
        result["quantPairs"] = publish.distill(run, rows, False)["paired"]
    return result


def receipt(base, out):
    results = {}
    for name in browser.RUNS:
        run, rows = browser.read_run(base, name)
        hub = name == "mrmhub"
        publish.verify_summary(rows, run["summary"], hub)
        results[name] = summary(run, rows, hub)
    require(not out.exists(), "Use a new path")
    out.write_text(json.dumps(results, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    receipt(args.base, args.out)
