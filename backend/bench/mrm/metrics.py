"""External grading only. An analytical target can have zero or one reportable peak."""

from __future__ import annotations

from collections import Counter

import numpy as np


def ratio(n, d):
    return n / d if d else None


def quantile(a, q):
    return float(np.quantile(a, q)) if a else None


def match(truth, pred, rt=0.1, *, inside=True):
    return bool(
        truth.positive
        and pred is not None
        and (not inside or truth.left < pred[0] < truth.right)
        and (rt is None or abs(truth.rt - pred[0]) <= rt + 1e-12)
    )


def relative(truth, pred):
    return abs(pred[1] - truth.area) / truth.area * 100


def counts(y, rt=0.1, *, inside=True):
    stats = Counter()
    errors = []
    rt_diffs = []
    for case, pred in y:
        ref = case.truth
        stats["total"] += 1
        if ref.positive:
            stats["positive"] += 1
        if match(ref, pred, rt, inside=inside):
            stats["tp"] += 1
            errors.append(relative(ref, pred))
            rt_diffs.append(abs(ref.rt - pred[0]))
        elif ref.positive:
            stats["wrongPeak" if pred is not None else "miss"] += 1
        else:
            stats["tn" if pred is None else "spurious"] += 1
    return summarize(stats, errors, rt_diffs)


def summarize(stats, errors, rt_diffs):
    tp, tn = stats["tp"], stats["tn"]
    pos, n = stats["positive"], stats["total"]
    fp = stats["wrongPeak"] + stats["spurious"]
    fn = pos - tp
    return {
        "total": n,
        "positive": pos,
        "negative": n - pos,
        "reported": tp + fp,
        "tp": tp,
        "tn": tn,
        "fp": fp,
        "fn": fn,
        "wrongPeak": stats["wrongPeak"],
        "miss": stats["miss"],
        "spurious": stats["spurious"],
        "accuracy": ratio(tp + tn, n),
        "recall": ratio(tp, pos),
        "precision": ratio(tp, tp + fp),
        "f1": ratio(2 * tp, 2 * tp + fp + fn),
        "falsePositiveRate": ratio(stats["spurious"], n - pos),
        "specificity": ratio(tn, n - pos),
        "medianRTError": quantile(rt_diffs, 0.5),
        "medianAPE": quantile(errors, 0.5),
        "p90APE": quantile(errors, 0.9),
        **{
            k: v
            for tol in (5, 10, 20)
            for hits in [sum(x <= tol + 1e-10 for x in errors)]
            for k, v in [
                (f"within{tol}", hits),
                (f"agreement{tol}", ratio(hits, tp)),
                (f"joint{tol}", ratio(hits, pos)),
            ]
        },
    }


def all_peaks(cases, results):
    # The original CLI's nearest one-to-one matching rule, with at most one reference per target.
    refs = predicted = matches = exact = 0
    errors = []
    for c, peaks in zip(cases, results, strict=True):
        t = c.truth
        refs += int(t.positive)
        predicted += len(peaks)
        p = min(peaks, key=lambda p: abs(t.rt - p[0]), default=None)
        if match(t, p, 0.1, inside=False):
            matches += 1
            exact += int(len(peaks) == 1)
            errors.append(relative(t, p))
        elif not t.positive and not peaks:
            exact += 1
    ok = sum(e <= 5 + 1e-10 for e in errors)
    return {
        "total": len(cases),
        "positive": refs,
        "reported": predicted,
        "tp": matches,
        "precision": ratio(matches, predicted),
        "recall": ratio(matches, refs),
        "f1": ratio(2 * matches, predicted + refs),
        "exact": exact,
        "exactRate": ratio(exact, len(cases)),
        "within5": ok,
        "agreement5": ratio(ok, matches),
        "joint5": ratio(ok, refs),
    }


def compare(cases, columns):
    pairs = list(zip(*columns.values(), strict=True))
    common = [i for i, c in enumerate(cases) if all(match(c.truth, p) for p in pairs[i])]
    return {key: counts((cases[i], values[i]) for i in common) for key, values in columns.items()}


def manual(cases_and_preds):
    """Independent reportability grades, including disagreements with the area table."""
    s = Counter()
    errors = []
    excluded = Counter()
    for case, pred in cases_and_preds:
        t = case.truth
        if t.report not in (0, 2):
            excluded["uncertain" if t.report == 1 else "missing"] += 1
            continue
        if t.report == 2 and not t.has_review_interval:
            excluded["noInterval"] += 1
            continue
        s["total"] += 1
        if t.report == 0:
            s["tn" if pred is None else "spurious"] += 1
            continue
        s["positive"] += 1
        if pred is None:
            s["miss"] += 1
        elif not t.reviewed_at(pred[0]):
            s["wrongPeak"] += 1
        else:
            s["tp"] += 1
            if t.concordant and match(t, pred):
                errors.append(relative(t, pred))
    classification = summarize(s, [], [])
    ok = sum(v <= 5 + 1e-10 for v in errors)
    return {
        **{
            k: v
            for k, v in classification.items()
            if k
            in (
                "total",
                "positive",
                "negative",
                "reported",
                "tp",
                "tn",
                "fp",
                "fn",
                "wrongPeak",
                "miss",
                "spurious",
                "accuracy",
                "precision",
                "recall",
                "f1",
                "falsePositiveRate",
                "specificity",
            )
        },
        "excluded": dict(excluded),
        "areaCompared": len(errors),
        "within5": ok,
        "agreement5": ratio(ok, len(errors)),
        "medianAPE": quantile(errors, 0.5),
    }


def score(cases, preds):
    y = list(zip(cases, preds, strict=True))
    out = counts(y)
    out["manual"] = manual(y)
    out["review"] = counts((c, p) for c, p in y if c.truth.concordant)
    out["direct"] = counts((c, p) for c, p in y if not c.remapped)
    out["boundaries"] = counts(y, rt=None)
    out["strictRT"] = counts(y, rt=0.05)
    return out
