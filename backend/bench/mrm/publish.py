"""Recount the public measurements from local rows, attach the browser audit and generate a portable report."""

from __future__ import annotations

import argparse
import csv
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from . import browser, metrics
from .source import digest, require

TEMPLATE = Path(__file__).with_name("views")
ARMS = ("current", "screen", "trained", "refined", "advised")


def within(p, tol=5):
    return p["err"] is not None and p["err"] <= tol + 1e-10


def supported(row, p):
    ref = row["reference"]
    return ref["positive"] and ref["confirmed"] and p["outcome"] == "hit" and p["manualCorrect"]


def recount(row, arm, hub=False):
    ref = row["reference"]
    p = row["predictions"][arm]
    rt = p["rt"]
    if rt is None:
        label = "miss" if ref["area"] > 0 else "rejected"
    elif ref["area"] <= 0:
        label = "spurious"
    elif abs(rt - ref["rt"]) <= 0.1 + 1e-12 and (hub or ref["start"] < rt < ref["end"]):
        label = "hit"
    else:
        label = "wrong"
    require(label == p["outcome"], "Mismatch in matching")
    if label == "hit":
        require(
            math.isclose(abs(p["area"] / ref["area"] - 1) * 100, p["err"], rel_tol=1e-10, abs_tol=1e-10),
            "Area mismatch",
        )
    else:
        require(p["err"] is None, "Compared an unmatched area")
    if not hub:
        manual = None
        if ref["report"] == 0:
            manual = rt is None
        elif (
            ref["report"] == 2
            and ref["reviewStart"] is not None
            and ref["reviewEnd"] is not None
            and 0 <= ref["reviewStart"] < ref["reviewEnd"]
        ):
            manual = rt is not None and ref["reviewStart"] <= rt <= ref["reviewEnd"]
        require(manual == p["manualCorrect"], "Manual decision mismatch")


def verify_summary(rows, summary, hub):
    for name in ARMS:
        for r in rows:
            recount(r, name, hub)
        if hub:
            for group, d in summary.items():
                for key, flag in (("manual", True), ("other", False)):
                    columns = [
                        r["predictions"][name]
                        for r in rows
                        if r["method"] == group and r["reference"]["manual"] == flag
                    ]
                    verify_totals(d[key][name], columns)
        else:
            columns = [r["predictions"][name] for r in rows]
            result = summary["targets"][name]
            verify_totals(result, columns)
            require(result["tn"] == sum(p["outcome"] == "rejected" for p in columns), "Incorrect TN")
            manual = result["manual"]
            require(
                manual["total"] == sum(p["manualCorrect"] is not None for p in columns),
                "Incorrect manual N",
            )
            require(
                manual["tp"] + manual["tn"] == sum(p["manualCorrect"] is True for p in columns),
                "Incorrect manual hits",
            )
            valid = [p for r, p in zip(rows, columns, strict=True) if supported(r, p)]
            require(
                manual["areaCompared"] == len(valid) and manual["within5"] == sum(map(within, valid)),
                "Incorrect MI",
            )


def verify_totals(stats, columns):
    require(stats["total"] == len(columns), "Incorrect N")
    require(stats["tp"] == sum(p["outcome"] == "hit" for p in columns), "Incorrect TP")
    for t in (5, 10, 20):
        require(stats[f"within{t}"] == sum(within(p, t) for p in columns), "Incorrect area count")


def human_comparison(rows):
    rows = [r for r in rows if r["predictions"]["current"]["manualCorrect"] is not None]
    result = {}
    for name in ARMS:
        pairs = [(r, r["predictions"]["current"], r["predictions"][name]) for r in rows]
        shared = [(a, b) for r, a, b in pairs if supported(r, a) and supported(r, b)]
        joint = [b for r, _, b in pairs if r["reference"]["confirmed"] and r["reference"]["positive"]]
        result[name] = {
            "n": len(rows),
            "wins": sum(b["manualCorrect"] and not a["manualCorrect"] for _, a, b in pairs),
            "losses": sum(a["manualCorrect"] and not b["manualCorrect"] for _, a, b in pairs),
            "shared": len(shared),
            "sharedBaseline5": sum(within(a) for a, b in shared),
            "shared5": sum(within(b) for a, b in shared),
            "allConfirmedPositives": len(joint),
            "correct5": sum(supported(r, b) and within(b) for r, _, b in pairs),
        }
    return result


def priorities(rows):
    measured = [r for r in rows if r["predictions"]["refined"]["rt"] is not None]
    result = {"measured": len(measured)}
    for group in ("warnings", "priority"):
        counts = Counter()
        for row in measured:
            p = row["predictions"]["refined"]
            bad = not within(p)
            flagged = (
                bool(row.get("modelWarnings", p.get("warnings")))
                if group == "warnings"
                else row["audit"]["priority"]["flagged"]
            )
            counts["errors"] += int(bad)
            counts["flagged"] += int(flagged)
            counts["caught"] += int(flagged and bad)
        result[group] = dict(counts)
    return result


def disagreement(rows):
    queued = [r for r in rows if r["audit"]["queued"]]
    groups = Counter()
    for r in queued:
        p = r["predictions"]
        candidate = p["refined"] if p["refined"]["rt"] == p["screen"]["rt"] else p["screen"]
        if candidate["manualCorrect"] is None:
            groups["ungraded"] += 1
        elif candidate["manualCorrect"]:
            groups["recovered"] += 1
        elif p["advised"]["manualCorrect"]:
            groups["falsePositive"] += 1
        else:
            groups["wrongPeak"] += 1
        groups["within5"] += int(within(candidate))
    return {"queued": len(queued), **groups}


def blockwise(rows, hub):
    """Leave out each method-target in turn. The range is descriptive, not a confidence interval."""
    blocks = defaultdict(Counter)
    for r in rows:
        if hub and (r["method"] != "analyte" or not r["reference"]["manual"]):
            continue
        stats = blocks[(r["method"], r["target"])]
        stats["total"] += 1
        for k in ["current", "refined", "advised"]:
            p = r["predictions"][k]
            if not hub and p["manualCorrect"] is not None:
                stats[(k, "manual")] += 1
                stats[(k, "correct")] += int(p["manualCorrect"])
            stats[(k, "positive")] += int(r["reference"]["area"] > 0)
            stats[(k, "hit")] += int(p["outcome"] == "hit")
            stats[(k, "ok")] += int(within(p))
    result = {"targets": len(blocks), "largestTarget": max(s["total"] for s in blocks.values())}
    pooled = Counter()
    for b in blocks.values():
        pooled.update(b)
    pairs = [("refined", "hit", "agreement5"), ("refined", "positive", "joint5")]
    if not hub:
        pairs.append(("advised", "manual", "manualAccuracy"))
    for other, den, key in pairs:
        num = "correct" if den == "manual" else "ok"

        def gap(c, other=other, num=num, den=den):
            if not c[("current", den)] or not c[(other, den)]:
                return None
            return c[(other, num)] / c[(other, den)] - c[("current", num)] / c[("current", den)]

        delta = [v for block in blocks.values() if (v := gap(pooled - block)) is not None]
        contributors = [v for block in blocks.values() if (v := gap(block)) is not None]
        if delta:
            result[key] = {
                "pooledDifference": gap(pooled),
                "omitOneMin": min(delta),
                "omitOneMax": max(delta),
                "targetsComparable": len(contributors),
                "targetsImproved": sum(v > 0 for v in contributors),
                "targetsDeclined": sum(v < 0 for v in contributors),
                "unweightedMeanDifference": metrics.ratio(sum(contributors), len(contributors)),
            }
    return result


def preview(signal):
    # Min/max by original time bin. All scoring and exported areas use full precision.
    x, y = signal.x, signal.y
    t = (x - x[0]) / (x[-1] - x[0])
    y = (y - y.min()) / max(1e-25, float(np.ptp(y)))
    indices = {0, len(x) - 1}
    cells = (t * 152).astype(int)
    for a, b in zip(
        np.r_[0, 1 + np.where(np.diff(cells))[0]],
        np.r_[1 + np.where(np.diff(cells))[0], len(x)],
        strict=True,
    ):
        indices.add(a + int(np.argmin(y[a:b])))
        indices.add(a + int(np.argmax(y[a:b])))
    pick = sorted(indices)
    tx = np.rint(t[pick] * 10000).astype(int)
    yy = np.rint(y[pick] * 1000).astype(int)
    return [float(x[0]), float(x[-1]), np.column_stack([tx, yy]).ravel().tolist()]


def pack(row, signal, hub):
    ref = row["reference"]
    choices = row["predictions"]

    def small(name):
        p = choices[name]
        return [
            p["rt"],
            p.get("start"),
            p.get("end"),
            p["area"],
            p["outcome"],
            p["err"],
            p.get("manualCorrect"),
        ]

    return {
        "i": row["id"],
        "m": row["method"],
        "c": row["center"],
        "a": [
            ref["rt"],
            ref.get("start"),
            ref.get("end"),
            ref["area"],
            ref.get("report"),
            ref.get("reviewStart"),
            ref.get("reviewEnd"),
            ref.get("manual"),
            ref.get("confirmed"),
        ],
        "p": [small(n) for n in ARMS],
        "q": row["audit"]["queued"],
        "f": row["audit"].get("priority"),
        "h": hub,
        "type": row.get("kind"),
        "mapped": row.get("override", row.get("remapped")),
        "w": row.get("modelWarnings", choices["refined"].get("warnings")),
        "s": preview(signal),
    }


def write_rows(path, rows):
    fields = ["id", "method", "injection", "target", "channel", "center", "kind", "remapped", "override"]
    truth = [
        "positive",
        "rt",
        "start",
        "end",
        "area",
        "report",
        "reviewStart",
        "reviewEnd",
        "confirmed",
        "manual",
    ]
    model = ["rt", "area", "start", "end", "outcome", "err", "signedPct", "manualCorrect"]
    with path.open("x", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(
            [
                *fields,
                *["ref_" + key for key in truth],
                "arm",
                *model,
                "ruleDisagrees",
                "reviewScore",
                "reviewFirst",
            ]
        )
        for r in rows:
            priority = r["audit"].get("priority") or {}
            for key, p in r["predictions"].items():
                w.writerow(
                    [
                        *[r.get(k) for k in fields],
                        *[r["reference"].get(k) for k in truth],
                        key,
                        *[p.get(k) for k in model],
                        r["audit"]["queued"],
                        priority.get("score"),
                        priority.get("flagged"),
                    ]
                )


def slim(group):
    return {
        k: {f: x for f, x in v.items() if not isinstance(x, dict) or f == "manual"}
        for k, v in group["targets"].items()
    }


def distill(report, rows, hub):
    s = report["summary"]
    if hub:
        return {
            kind: {
                field: sub[field]
                for field in [
                    "manual",
                    "manualCommon",
                    "manualNoOverride",
                    "manualNonblank",
                    "other",
                    "all",
                ]
            }
            for kind, sub in s.items()
        }
    return {
        "all": slim(s),
        "methods": {k: slim(v) for k, v in s["methods"].items()},
        "domains": {k: slim(v) for k, v in s["domains"].items()},
        "raw": s["raw"],
        "annotations": s["annotations"],
        "eligibility": report["meta"]["coverage"],
        "pairing": human_comparison(rows),
        "sensitivity": {
            k: {f: v[f] for f in ("boundaries", "strictRT", "direct", "review")}
            for k, v in s["targets"].items()
        },
        "paired": {
            k: {
                "n": r["common"]["current"]["tp"],
                "before": r["common"]["current"]["within5"],
                "after": r["common"][k]["within5"],
                "wins": r["won"],
                "losses": r["lost"],
                "quantWon": r["quantWon"],
                "quantLost": r["quantLost"],
            }
            for k, r in s["changes"].items()
        },
    }


def build(base, out):
    require(not out.exists(), "Use a new directory")
    out.mkdir(mode=0o700, parents=True)
    meta = json.loads((base / "browser" / "summary.json").read_text())
    data = {"browser": meta, "examples": [], "studies": {}, "audits": {}}
    for name in browser.RUNS:
        hub = name == "mrmhub"
        report, rows = browser.read_run(base, name)
        verify_summary(rows, report["summary"], hub)
        audit = [
            json.loads(line) for line in (base / "browser" / (name + ".ndjson")).read_text().splitlines()
        ]
        require(digest(audit) == meta["checks"][name]["digest"], "Browser audit integrity")
        for r, a in zip(rows, audit, strict=True):
            require(r["id"] == a["id"], "Non-aligned browser rows")
            r["audit"] = a
        write_rows(out / (name + ".csv"), rows)
        if name in ("mrmhub", "independent"):
            for r, signal in zip(rows, browser.inputs(name, rows), strict=True):
                data["examples"].append(pack(r, signal, hub))
        data["studies"][name] = distill(report, rows, hub)
        data["studies"][name]["targetSensitivity"] = blockwise(rows, hub)
        groups = {"all": rows}
        if hub:
            groups["manual"] = [r for r in rows if r["method"] == "analyte" and r["reference"]["manual"]]
            groups["manualHits"] = [
                r for r in groups["manual"] if r["predictions"]["refined"]["outcome"] == "hit"
            ]
        else:
            groups.update(
                {k: [r for r in rows if r["method"] == k] for k in sorted({r["method"] for r in rows})}
            )
        data["audits"][name] = {
            "digest": report["meta"]["rowDigest"],
            "priority": {k: priorities(v) for k, v in groups.items()},
            "secondLook": {k: disagreement(v) for k, v in groups.items()} if not hub else {},
        }
        print(name, len(rows), "verified", flush=True)
    (out / "audit.json").write_text(json.dumps(data["audits"], indent=2))
    template = (TEMPLATE / "report.html").read_text()
    script = (TEMPLATE / "report.js").read_text()
    style = (TEMPLATE / "report.css").read_text()
    payload = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).replace(
        "<", "\\u003c"
    )
    (out / "index.html").write_text(
        template.replace("/*STYLES*/", style).replace("/*CODE*/", script).replace("/*DATA*/", payload)
    )
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    build(args.base, args.out)
