"""Generate a standalone local report and an aggregate-only public scorecard."""

from __future__ import annotations

import argparse
import base64
import csv
import json
from collections import Counter
from pathlib import Path

import numpy as np

from ..mrm.source import digest, require
from . import assurance, compare, eic, evaluate

ASSETS = Path(__file__).with_name("views")
DISPLAY = ("hub", "primary", "transfer", "quality", "korea", "isas", "fleury", "lipid", "food", "assay")
SHORT = ("standard", "first", "second", "third", "combined")
FIRST = {**assurance.EPOCHS, "hub": "combined"}


def eic_audit(folder):
    """Keep the prospective score. Audit an inferred CSV recoding on the *same* frozen predictions."""
    report = json.loads((folder / "summary.json").read_text())
    rows = list(eic.archive_rows(folder))
    require(len(rows) == 255_000, "Missing EIC row")
    for i, batch in enumerate(report["samples"]):
        require(digest(rows[i * 5000 : i * 5000 + 5000]) == batch["digest"], "Changed EIC prediction")
    require(eic.presence(rows) == report["primary"], "Initial EIC score changed")
    recode = {True: None, False: True, None: False}
    for r in rows:
        for k in ("expert", "processed"):
            r[k] = recode[r[k]]
    flow = Counter()
    zeros = Counter()
    single = Counter()
    for sample, _features, signals in eic.read_traces(eic.verified_record("signal")):
        if signals is None:
            continue
        for i, v in enumerate(signals):
            row = rows[sample * 5000 + i]
            require(row["sample"] == sample + 1 and row["row"] == i + 1, "Sample order changed")
            key = {True: "1", False: "0", None: "blank"}
            orig = key[row["expert"]]
            final = key[row["processed"]]
            flow[orig + " to " + final] += 1
            active = np.count_nonzero(v[:, 0])
            if not active:
                zeros[orig] += 1
            if active == 1:
                single[orig + " to " + final] += 1
    return dict(
        records=report["records"],
        invalid=report["invalid"],
        sourceDigest=digest([p["digest"] for p in report["samples"]]),
        originalConvention=report["primary"],
        cleanedOriginal=report["cleaned"],
        allZero=dict(zeros),
        onePoint=dict(single),
        cleanup=dict(flow),
        inferred=eic.presence(rows),
        inferredProcessed=eic.presence(rows, key="processed"),
        inferredVerifiedIdsOnly=eic.presence(rows, only_linked=True),
        inferredCentral=eic.presence(rows, central=True),
    )


def trial_summary(records, key):
    pair = compare.description(records)
    fields = (
        "n",
        "positive",
        "negative",
        "tp",
        "tn",
        "wrong",
        "miss",
        "spurious",
        "accuracy",
        "precision",
        "recall",
        "f1",
        "fpr",
        "within5",
        "agreement5",
        "joint5",
        "agreement10",
        "agreement20",
        "medianAPE",
        "p90APE",
    )
    return {
        "testedArm": key,
        "n": pair["records"],
        "samples": pair["samples"],
        "targets": pair["targets"],
        "proposalCounts": dict(
            Counter(r["change" if key == "combined" else key]["action"] for r in records)
        ),
        "original": {k: pair["scores"][k] for k in ("standard", key)},
        "paired": pair["pairs"][key],
        "releaseReplay": {k: {f: v[f] for f in fields} for k, v in pair["scores"].items()},
        "releasePair": pair["pairs"]["combined"],
        "changesByTarget": compare.by_target(records),
    }


def temporal_breakdown(cases, entries):
    offsets = []
    spans = []
    sizes = []
    at_reference = []
    first_step = []
    for case, row in zip(cases, entries, strict=True):
        require(case.identity == row["id"], "Incorrect timing reference")
        label = case.label
        if not label.positive:
            continue
        signal = case.signal
        offsets.append(abs(signal.center - label.rt))
        if label.lo is None:
            continue
        i, j = [int(np.argmin(abs(signal.x - t))) for t in (label.lo, label.hi)]
        if i >= j:
            continue
        x, y = signal.x[i : j + 1], signal.y[i : j + 1]
        z = np.maximum(0, y - min(y[0], y[-1]))
        spans.append(label.hi - label.lo)
        sizes.append(j - i)
        at_reference.append(abs(np.trapezoid(z, x) * 60 / label.area - 1) <= 0.05 + 1e-12)
        first_step.append(abs(np.trapezoid(z) * (x[1] - x[0]) * 60 / label.area - 1) <= 0.05 + 1e-12)
    return dict(
        positives=len(offsets),
        aboveStandard=sum(x > 0.5 for x in offsets),
        aboveUpper=sum(x > 1.75 for x in offsets),
        medianSpan=float(np.median(spans)) if spans else None,
        medianIntervals=float(np.median(sizes)) if sizes else None,
        limits=len(spans),
        lowerEndpoint5=int(sum(at_reference)),
        firstInterval5=int(sum(first_step)),
    )


def profile(signal):
    """Preview only. Preserve extrema in time bins, scoring always sees all points."""
    x, y = signal.x, signal.y
    lo, hi = float(y.min()), float(y.max())
    span = max(1e-16, hi - lo)
    t = (x - x[0]) / (x[-1] - x[0])
    if len(x) > 420:
        groups = (t * 205).astype(int)
        idx = {0, len(t) - 1}
        cuts = np.r_[0, 1 + np.flatnonzero(np.diff(groups)), len(t)]
        for a, b in zip(cuts[:-1], cuts[1:], strict=True):
            idx.add(a + int(np.argmin(y[a:b])))
            idx.add(a + int(np.argmax(y[a:b])))
        selected = sorted(idx)
    else:
        selected = range(len(t))
    q = np.column_stack((t[selected], (y[selected] - lo) / span))
    encoded = base64.b64encode(np.rint(q * 65535).astype("<u2").tobytes()).decode()
    return [float(x[0]), float(x[-1]), lo, span, encoded]


def compact(name, r, s, box):
    label = r["label"]

    def curve(key):
        p = compare.peak(r, key)
        assessment = r["arms"][key]
        if p is None:
            return [None, None, None, None, None, None, assessment["status"], None]
        w = p["integral"]
        return [
            p["rt"],
            w["start"],
            w["end"],
            w["area"],
            w["leftY"],
            w["rightY"],
            assessment["status"],
            assessment.get("signedPct"),
        ]

    key = FIRST[name]
    measure = "change" if key == "combined" else key
    return {
        "group": name,
        "id": r["id"],
        "target": r["target"],
        "center": r["center"],
        "label": label,
        "standard": curve("standard"),
        "test": curve(key),
        "release": curve("combined"),
        "change": r[measure]["action"],
        "changeNow": r["change"]["action"],
        "plot": box,
        "signal": profile(s),
    }


def export_csv(folder, name, items):
    with (folder / (name + ".csv")).open("x", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "id",
                "group",
                "sample",
                "target",
                "channel",
                "nominal_min",
                "reference_type",
                "positive",
                "ref_rt",
                "ref_start",
                "ref_end",
                "ref_area",
                "arm",
                "rt",
                "start",
                "end",
                "baseline",
                "left_y",
                "right_y",
                "area_response_s",
                "status",
                "signed_error_pct",
                "within_5_if_matched",
                "proposal_at_release",
            ]
        )
        for r in items:
            t = r["label"]
            for key in SHORT:
                p = compare.peak(r, key)
                w = p["integral"] if p else {}
                g = r["arms"][key]
                writer.writerow(
                    [
                        r["id"],
                        r["group"],
                        r["sample"],
                        r["target"],
                        r["channel"],
                        r["center"],
                        t["origin"],
                        t["positive"],
                        t["rt"],
                        t["lo"],
                        t["hi"],
                        t["area"],
                        key,
                        p["rt"] if p else None,
                        *[w.get(k) for k in ("start", "end", "baseline", "leftY", "rightY", "area")],
                        g["status"],
                        g.get("signedPct"),
                        evaluate.within(g) if g["status"] == "hit" else None,
                        r["change"]["action"],
                    ]
                )


def build(base, plots, out, *, classification=None, worker=None):
    require(not out.exists(), "Choose a new report folder")
    out.mkdir(parents=True, mode=0o700)
    diagnostics = json.loads((plots / "manual.json").read_text())
    result = json.loads((plots / "summary.json").read_text())
    require(digest(diagnostics) == result["recordDigest"], "Wrong source investigation")
    lookup = {p["id"]: p for p in diagnostics}
    dashboard = {"reports": {}, "diagnosis": result, "examples": []}
    aggregate = dashboard["reports"]
    last = []
    third = []
    for name in (*DISPLAY, "fit", "previous", "validation", "supplement"):
        meta, rows = assurance.read_group(base, name)
        require(meta["files"] == compare.hashes(), "Different measurement revision")
        export_csv(out, name, rows)
        if name in assurance.LAST:
            last.extend(rows)
        if name in ("korea", "isas", "fleury"):
            third.extend(rows)
        trial = FIRST.get(name, "combined")
        card = trial_summary(rows, trial)
        card["digest"] = meta["rowsDigest"]
        aggregate[name] = card
        if name not in DISPLAY:
            continue
        cases, _ = compare.get_cases(name)
        card["timingDiagnostic"] = temporal_breakdown(cases, rows)
        card["bySource"] = {
            k: {
                "n": m["records"],
                "samples": m["samples"],
                "targets": m["targets"],
                "old": m["scores"]["standard"],
                "trial": m["scores"][trial],
            }
            for k, m in meta["summary"]["groups"].items()
        }
        if name in assurance.LAST:
            card["range"] = meta["summary"]["clusterRanges"]
        for r, c in zip(rows, cases, strict=True):
            require(r["id"] == c.identity, "Sample changed")
            box = None
            if name == "hub":
                diagnostic = lookup[f"Hub-{c.sample:02d}-{c.target:03d}"]
                require(
                    diagnostic["referenceArea"] == c.label.area
                    and diagnostic["standard"] == r["standard"]["peak"],
                    "Inconsistent MI case",
                )
                box = {
                    "graph": diagnostic["plot"],
                    "tests": diagnostic["signedErrors"],
                    "best": diagnostic.get("bestPossibleError"),
                }
            dashboard["examples"].append(compact(name, r, c.signal, box))
        print("Ready", name, flush=True)
    aggregate["pooled"] = trial_summary(last, "combined")
    aggregate["pooled"]["range"] = compare.cluster_ranges(last)
    aggregate["thirdPooled"] = trial_summary(third, "third")
    if classification is not None:
        dashboard["classification"] = eic_audit(classification)
    if worker is not None:
        checks = json.loads((worker / "verified.json").read_text())
        require(
            all(checks[k]["rowsDigest"] == aggregate[k]["digest"] for k in checks),
            "Review version mismatch",
        )
        if all("browser" in v for v in checks.values()):
            dashboard["browser"] = {
                "cases": sum(x["records"] for x in checks.values()),
                "maxDifference": max(v["browser"]["maxRelativeDifference"] for v in checks.values()),
            }
    card = {k: v for k, v in dashboard.items() if k != "examples"}
    (out / "summary.json").write_text(json.dumps(card, indent=2, allow_nan=False) + "\n")
    write_html(out, dashboard)
    return card


def write_html(out, dashboard):
    html = (ASSETS / "report.html").read_text()
    data = json.dumps(dashboard, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")
    (out / "index.html").write_text(
        html.replace(
            "/*STYLE*/",
            (ASSETS.parents[1] / "mrm" / "views" / "report.css").read_text()
            + "\n"
            + (ASSETS / "report.css").read_text(),
        )
        .replace("/*JS*/", (ASSETS / "report.js").read_text())
        .replace("/*DATA*/", data)
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--base", type=Path, required=True)
    cli.add_argument("--plots", type=Path, required=True)
    cli.add_argument("--out", type=Path, required=True)
    cli.add_argument("--classification", type=Path)
    cli.add_argument("--worker", type=Path)
    args = cli.parse_args()
    build(args.base, args.plots, args.out, classification=args.classification, worker=args.worker)
