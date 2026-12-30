"""Run the shipped signal-only TypeScript path. No manual RT, labels or IDs cross into prediction."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import time
from collections import Counter
from pathlib import Path

import numpy as np

from . import baseline, metrics
from .corpus import SPLITS, load, manifest
from .source import DEFAULT, digest, require, sha

MODEL = baseline.ROOT / "src/engine/mrm-trees.json"
FIRST = Path(__file__).with_name("first-trees.json")
JS = """
import { readFileSync } from 'node:fs'
import { candidates, screen, selectTarget } from './src/engine/targeted.ts'
const {models,rows}=JSON.parse(readFileSync(0,'utf8'))
const results=rows.map(([x,y,center])=>{
  const options=candidates(x.map((v,i)=>[v,y[i]]),center);
  const decisions=[screen(options), ...models.map(m=>selectTarget(options,m))];
  return decisions.map(r=>({
    peak:r.peak,score:r.score,runnerUp:r.runnerUp,reason:r.reason,n:r.candidates,
    warnings:r.warnings,spread:r.spread,quality:r.quality,
  }));
});
process.stdout.write(JSON.stringify(results));
"""


def forecast(signals, models):
    """Pass only time, intensity and published method RT to the executable."""
    out = []
    for i in range(0, len(signals), 300):
        rows = [[s.x.tolist(), s.y.tolist(), s.center] for s in signals[i : i + 300]]
        run = subprocess.run(
            ["node", "--input-type=module", "-e", JS],
            cwd=baseline.ROOT,
            input=json.dumps({"models": models, "rows": rows}, allow_nan=False),
            text=True,
            timeout=160,
            env={"PATH": os.environ["PATH"]},
            capture_output=True,
        )
        if run.returncode:
            raise RuntimeError(run.stderr[:420])
        chunk = json.loads(run.stdout)
        require(len(chunk) == len(rows), "Missing forecasts")
        out.extend(chunk)
    return out


def area_audit(cases):
    """Diagnostic only, never passed to the prediction stage."""
    groups = {}
    for method in sorted({c.method for c in cases}):
        values = []
        for c in cases:
            if not c.truth.positive or c.method != method:
                continue
            t, x, y = c.truth, c.signal.x, c.signal.y
            i = int(np.argmin(abs(x - t.left)))
            j = int(np.argmin(abs(x - t.right)))
            if i >= j:
                continue
            X, Y = x[i : j + 1], y[i : j + 1]
            base = Y[0] + (X - X[0]) / (X[-1] - X[0]) * (Y[-1] - Y[0])
            denom = t.area
            values.append(
                [float(np.trapezoid(a, X) * 60 / denom) for a in [Y, np.maximum(0, Y - base), Y - Y.min()]]
            )
        table = np.asarray(values)
        groups[method] = {}
        if not values:
            continue
        for k, name in enumerate(("raw", "chord", "minimum")):
            rat = table[:, k]
            groups[method][name] = {
                "n": len(values),
                "medianRatio": float(np.median(rat)),
                "agreement5": float(np.mean(abs(rat - 1) <= 0.05)),
            }
    return groups


def compact_decision(decision):
    picked = decision["peak"]
    return [picked["rt"], picked["integral"]["area"]] if picked else None


def paired_change(pairs, baseline_key, method):
    def decision(c, p):
        return metrics.match(c.truth, p) or (not c.truth.positive and p is None)

    wins = losses = quant_wins = quant_losses = 0
    for example, choices in pairs:
        a, b = choices[baseline_key], choices[method]
        first, other = decision(example, a), decision(example, b)
        wins += other and not first
        losses += first and not other
        if example.truth.positive:
            before = first and metrics.relative(example.truth, a) <= 5 + 1e-10
            after = other and metrics.relative(example.truth, b) <= 5 + 1e-10
            quant_wins += after and not before
            quant_losses += before and not after
    return dict(won=wins, lost=losses, quantWon=quant_wins, quantLost=quant_losses)


def aggregate(cases, raw, preds):
    every = {k: metrics.score(cases, p) for k, p in preds.items()}
    changes = {}
    pairs = [(c, {k: p[i] for k, p in preds.items()}) for i, c in enumerate(cases)]
    for name, v in preds.items():
        if name == "current":
            continue
        changes[name] = {
            "common": metrics.compare(cases, {"current": preds["current"], name: v}),
            **paired_change(pairs, "current", name),
        }
    return {
        "raw": metrics.all_peaks(cases, raw),
        "targets": every,
        "changes": changes,
        "annotations": dict(
            Counter(
                f"{'positive' if c.truth.positive else 'negative'}/review_{c.truth.report}" for c in cases
            )
        ),
        "remapped": sum(c.remapped for c in cases),
        "injections": len({(c.method, c.injection) for c in cases}),
        "specimens": len({c.group for c in cases}),
        "analytes": len({(c.method, c.target) for c in cases}),
    }


def split_summary(cases, raw, preds, attr):
    out = {}
    for name in sorted(set(map(attr, cases))):
        index = [i for i, c in enumerate(cases) if attr(c) == name]
        out[name] = aggregate(
            [cases[i] for i in index],
            [raw[i] for i in index],
            {k: [p[i] for i in index] for k, p in preds.items()},
        )
    return out


def warning_audit(cases, preds, decisions):
    groups = {"stable": [], "flagged": [], "marginal": [], "rejected": []}
    reasons = Counter()
    for c, p, r in zip(cases, preds, decisions, strict=True):
        warnings = r.get("warnings", [])
        reasons.update(warnings)
        if p is None:
            group = "marginal" if warnings else "rejected"
        else:
            group = "flagged" if warnings else "stable"
        groups[group].append((c, p))
    return {
        "reasons": dict(reasons),
        **{k: metrics.counts(examples) for k, examples in groups.items()},
    }


def assemble(cases, raw, details, names):
    require(
        len(cases) == len(details) and all(len(row) == len(names) for row in details),
        "Prediction count mismatch",
    )
    predictions = {"current": [baseline.pick(ps, c.signal) for ps, c in zip(raw, cases, strict=True)]}
    for j, name in enumerate(names):
        predictions[name] = [compact_decision(r[j]) for r in details]
    if "refined" in names:
        # A separate, hypothetical report-only projection. All measurements stay in 'refined'.
        winners = [r[names.index("refined")] for r in details]
        predictions["advised"] = [
            compact_decision(r) if r["peak"] and r["quality"]["recommend"] else None for r in winners
        ]
    summary = aggregate(cases, raw, predictions)
    summary["methods"] = split_summary(cases, raw, predictions, lambda c: c.method)
    summary["domains"] = split_summary(
        cases, raw, predictions, lambda c: "RP" if c.method == "RP" else "HILIC"
    )
    summary["warnings"] = {
        name: warning_audit(cases, predictions[name], [d[j] for d in details])
        for j, name in enumerate(names)
        if name != "screen"
    }
    summary["blocks"] = split_summary(cases, raw, predictions, lambda c: c.group[1])
    summary["diagnostic"] = area_audit(cases)
    rows = []
    for i, c in enumerate(cases):
        t = c.truth
        options = {}
        for k, ps in predictions.items():
            p = ps[i]
            hit = metrics.match(t, p)
            outcome = (
                "hit"
                if hit
                else "wrong"
                if p and t.positive
                else "spurious"
                if p
                else "miss"
                if t.positive
                else "rejected"
            )
            options[k] = dict(
                rt=p[0] if p else None,
                area=p[1] if p else None,
                err=metrics.relative(t, p) if hit else None,
                outcome=outcome,
                signedPct=(p[1] / t.area - 1) * 100 if hit else None,
            )
            if t.report == 0:
                options[k]["manualCorrect"] = p is None
            elif t.report == 2 and t.has_review_interval:
                options[k]["manualCorrect"] = bool(p and t.reviewed_at(p[0]))
            else:
                options[k]["manualCorrect"] = None
            if k == "current":
                if p:
                    options[k].update(start=p[3], end=p[4])
            else:
                r = details[i][names.index("refined" if k == "advised" else k)]
                options[k].update(
                    score=r.get("score"),
                    runnerUp=r.get("runnerUp"),
                    candidates=r["n"],
                    reason="quality" if p is None and r["peak"] else r["reason"],
                    quality=r.get("quality"),
                    warnings=r.get("warnings"),
                    spread=r.get("spread"),
                )
                if p:
                    a = r["peak"]["integral"]
                    options[k].update(
                        start=a["start"],
                        end=a["end"],
                        baseline=a["baseline"],
                        scale=a["scale"],
                        leftY=a["leftY"],
                        rightY=a["rightY"],
                        index=r["peak"]["index"],
                    )
        rows.append(
            dict(
                id=c.identity,
                method=c.method,
                injection=c.injection,
                target=c.target,
                channel=c.trace,
                group=list(c.group),
                remapped=c.remapped,
                center=c.signal.center,
                reference=dict(
                    positive=t.positive,
                    rt=t.rt,
                    area=t.area,
                    start=t.left,
                    end=t.right,
                    report=t.report,
                    confirmed=t.concordant,
                    reviewStart=t.review_left,
                    reviewEnd=t.review_right,
                ),
                count=len(raw[i]),
                nearest=min(raw[i], key=lambda p: abs(t.rt - p[0]), default=None) if t.positive else None,
                predictions=options,
            )
        )
    return summary, rows


def run(parts, out, *, root=DEFAULT, weights=None):
    require(len(set(parts)) == len(parts) and set(parts) <= SPLITS.keys() and parts, "Invalid split")
    require(not out.exists(), "Use a new directory")
    models = weights if weights is not None else {"trained": FIRST, "refined": MODEL}
    clean = {name: json.loads(path.read_text()) for name, path in models.items()}
    names = ["screen", *clean]
    out.mkdir(mode=0o700, parents=True)
    allcases = []
    allraw = []
    details = []
    meta = {
        "splits": manifest(root),
        "partitions": parts,
        "modelDigests": {n: sha(p.read_bytes()) for n, p in models.items()},
        "sourceDigests": {
            path: sha((baseline.ROOT / path).read_bytes())
            for path in [
                "src/engine/peaks.ts",
                "src/engine/targeted.ts",
                "src/types/analysis.ts",
                "backend/bench/mrm/source.py",
                "backend/bench/mrm/corpus.py",
                "backend/bench/mrm/baseline.py",
                "backend/bench/mrm/evaluate.py",
                "backend/bench/mrm/metrics.py",
                "backend/bench/mrm/train.py",
                "backend/bench/mrm/candidates.py",
            ]
        },
        "coverage": {},
    }
    for part in parts:
        started = time.perf_counter()
        cases, counts = load(part, root)
        meta["coverage"][part] = counts
        signals = [c.signal for c in cases]
        raw = baseline.full(signals)
        output = forecast(signals, list(clean.values()))
        allcases.extend(cases)
        allraw.extend(raw)
        details.extend(output)
        print(part, len(cases), round(time.perf_counter() - started, 2), "seconds", flush=True)
    require(len({c.identity for c in allcases}) == len(allcases), "Overlapping records")
    summary, rows = assemble(allcases, allraw, details, names)
    meta["rowDigest"] = digest(rows)
    with (out / "cases.ndjson").open("x") as f:
        for r in rows:
            print(json.dumps(r, ensure_ascii=False, allow_nan=False), file=f)
    report = {"meta": meta, "summary": summary}
    (out / "summary.json").write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False))
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=DEFAULT)
    parser.add_argument(
        "--part",
        choices=["fit", "validation", "test", "external", "independent", "supplement"],
        required=True,
    )
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    result = run(
        ["test", "external"] if args.part == "independent" else [args.part], args.out, root=args.root
    )
    for k, m in result["summary"]["targets"].items():
        print(
            k,
            {
                key: m[key]
                for key in (
                    "total",
                    "positive",
                    "tp",
                    "tn",
                    "accuracy",
                    "f1",
                    "within5",
                    "agreement5",
                    "joint5",
                )
            },
        )


if __name__ == "__main__":
    main()
