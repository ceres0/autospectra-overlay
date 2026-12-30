"""Export anonymous study aggregates, plus local row-level decisions for independent audit."""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

from ..interference import assurance
from ..mrm.source import digest, require
from . import source

# The first prespecified reading of every group is never replaced by a rerun.
FIRST = {
    "lipid": None,
    "dev": None,
    "primary": "E",
    "mito": "G",
    "transfer": "J",
    "reserve": "K",
    "final": "L",
}
ROUNDS = ("frozen", "profiles", "guarded", "release", "review")
RATES = ("accuracy", "precision", "recall", "fpr", "agreement5", "joint5", "weakRecall")


def compact(result):
    numerical = ("n", "positive", "negative", "tp", "spurious", "tn", "wrong", "miss", "within5", "weakN")
    return {k: result[k] for k in (*numerical, *RATES)}


def stage_report(folder, stage):
    reports = [json.loads((folder / batch / stage / "summary.json").read_text()) for batch in ROUNDS]
    for parent, child in zip(reports[:-1], reports[1:], strict=True):
        require(
            parent["rowsDigest"] == child["parent"] and parent["lock"] == child["parentLock"],
            "Evidence link failed",
        )
    results = {a: r for report in reports for a, r in report["results"].items()}
    sensitivity = json.loads((folder / "review" / stage / "sampling.json").read_text())
    first = FIRST[stage]
    selected = list(dict.fromkeys(a for a in (first, "L") if a))
    main = {}
    for group in ("balanced", "natural"):
        baseline = results["L"][group]
        main[group] = dict(
            D=compact(baseline["before"]),
            runs=baseline["runs"],
            negativeRuns=baseline["negativeRuns"],
            channels=baseline["channels"],
            variants={
                a: dict(
                    after=compact(results[a][group]["after"]),
                    moves=results[a][group]["moves"],
                    criteria=results[a][group]["criteria"],
                    decisions=results[a][group]["decisions"],
                    review=results[a][group]["reviewStatus"],
                    fprDifference95=results[a][group]["intervals"].get("fpr"),
                    recallDifference95=results[a][group]["intervals"].get("recall"),
                    agreementDifference95=results[a][group]["intervals"].get("agreement5"),
                )
                for a in selected
            },
            avoidedByEvidence={a: results[a][group]["moves"]["avoidedFP"] for a in ("L0", "LC", "LR", "L")},
            history=reports[1]["coverage"][group],
        )
    # Compact per-document counts allow independent denominator checks.
    document = {}
    for name, items in results["L"]["byDocument"].items():
        document[name] = {}
        for part, result in items.items():
            before = result["before"]
            document[name][part] = [
                before["positive"],
                before["negative"],
                before["tp"],
                before["within5"],
                before["spurious"],
                result["after"]["spurious"],
                result["moves"]["lost"],
            ]
    return dict(
        role=first or "development",
        firstRead=first,
        counts=main,
        documents=document,
        eligible=reports[0]["admission"]["n"],
        matched=reports[0]["admission"]["matched"],
        cohort=reports[0]["admission"]["cohortDigest"],
        pairing=reports[0]["admission"]["matchedDigest"],
        outputs={v: m["rowsDigest"] for v, m in zip(ROUNDS, reports, strict=True)},
        sensitivity={a: sensitivity[a] for a in selected},
    )


def evidence(root):
    return dict(
        design="D vs prespecified first arm vs L. Only final is a new test of L.",
        fractions="Unit fractions. FPR difference is candidate minus D. Same subjects can contribute multiple channels.",
        documentOrder=["positive", "negative", "hitD", "within5D", "fpD", "fpL", "lostL"],
        baseline="f215351",
        stages={s: stage_report(root, s) for s in FIRST},
        reviewedDocuments=len(source.INDEX),
        earlier=json.loads((root / "frozen" / "lipid" / "diagnostic.json").read_text()),
    )


def export(root, path):
    data = evidence(root)
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )
    return digest(data)


def local_decisions(root, path):
    """Numeric decisions only. Original respondent identifiers and point arrays never enter the export."""
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(
            [
                "stage",
                "id",
                "matched",
                "weak",
                "manualPositive",
                "expectedMinutes",
                "referenceRT",
                "referenceArea",
                "predictedRT",
                "predictedArea",
                "baseline",
                "firstVersion",
                "firstOutcome",
                "L",
                "reason",
                "LStatus",
                "errorPct",
                "history",
                "supportingPeers",
                "continuousScans",
                "quality",
            ]
        )
        for stage, first in FIRST.items():
            _, rows = assurance.read_group(root / "review", stage)
            for r in rows:
                label = r["label"]
                peak = r["peak"]
                e = r["checks"]["E"].get("evidence", {})
                w.writerow(
                    [
                        stage,
                        r["id"],
                        r["balanced"],
                        r["weak"],
                        label["positive"],
                        r["center"],
                        label["rt"],
                        label["area"],
                        peak["rt"] if peak else None,
                        peak["integral"]["area"] if peak else None,
                        r["arms"]["D"]["status"],
                        first,
                        r["arms"][first]["status"] if first else None,
                        r["checks"]["L"]["decision"],
                        r["checks"]["L"]["reason"],
                        r["arms"]["L"]["status"],
                        r["arms"]["L"].get("signedPct"),
                        r["profile"]["decision"],
                        r["checks"]["F"]["peers"]["supporting"],
                        e.get("support"),
                        e.get("quality"),
                    ]
                )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--decisions", action="store_true")
    args = p.parse_args()
    print(export(args.out, args.out / "summary.json"))
    if args.decisions:
        local_decisions(args.out, args.out / "decisions.csv")
