"""Paired scoring. Truth never enters numerical measurement."""

from __future__ import annotations

from collections import Counter, defaultdict

import numpy as np

from ..interference.evaluate import score, within
from ..mrm.metrics import ratio
from ..mrm.source import require

METRICS = ("fpr", "recall", "agreement5", "joint5", "accuracy", "precision", "weakRecall")


def means(grades, weak):
    data = score(grades)
    data["weakRecall"] = ratio(
        sum(g["status"] == "hit" and w for g, w in zip(grades, weak, strict=True)), sum(weak)
    )
    data["weakN"] = sum(weak)
    return data


def indicator(g, w):
    hit = g["status"] == "hit"
    fp = g["status"] == "spurious"
    tn = g["status"] == "rejected"
    pos = not (tn or fp)
    return [pos, not pos, hit, tn, fp, within(g), g["status"] in ("wrong", "hit", "spurious"), w, hit and w]


def values(counts):
    pos, neg, tp, tn, fp, good, reports, weak, weak_hit = counts.T
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.array(
            [
                fp / neg,
                tp / pos,
                good / tp,
                good / pos,
                (tp + tn) / (pos + neg),
                tp / reports,
                weak_hit / weak,
            ]
        ).T


def intervals(rows, arm, seed=20261230, draws=2000):
    """Sample runs, not individual transitions. Fixed, previously drawn pair membership."""
    groups = defaultdict(dict)
    for row in rows:
        group = groups[row["group"]]
        counts = group.setdefault(row["sample"], np.zeros((2, 9)))
        for i, key in enumerate(("D", arm)):
            counts[i] += indicator(row["arms"][key], row["weak"])
    total = np.zeros((draws, 2, 9))
    rng = np.random.default_rng(seed)
    for group in sorted(groups):
        runs = groups[group]
        sums = np.array([runs[s] for s in sorted(runs)])
        indexes = rng.integers(len(sums), size=(draws, len(sums)))
        total += sums[indexes].sum(axis=1)
    differences = values(total[:, 1]) - values(total[:, 0])
    result = {}
    for metric, col in zip(METRICS, differences.T, strict=True):
        valid = col[np.isfinite(col)]
        result[metric] = dict(
            bounds=np.quantile(valid, [0.025, 0.975]).tolist() if valid.size else None,
            valid=int(valid.size),
        )
    return result


def moves(before, after):
    counts = Counter()
    for x, y in zip(before, after, strict=True):
        a, b = x["status"], y["status"]
        counts["lost"] += int(a == "hit" and b != "hit")
        counts["gained"] += int(b == "hit" and a != "hit")
        counts["avoidedFP"] += int(a == "spurious" and b != "spurious")
        counts["newFP"] += int(a != "spurious" and b == "spurious")
        counts["bothFP"] += int(a == b == "spurious")
        counts["lostGood"] += int(within(x) and not within(y))
        counts["gainedGood"] += int(within(y) and not within(x))
        if a == b == "hit":
            counts["both"] += 1
            counts["bothGoodBefore"] += int(within(x))
            counts["bothGoodAfter"] += int(within(y))
    return {
        k: counts[k]
        for k in (
            "lost",
            "gained",
            "avoidedFP",
            "newFP",
            "bothFP",
            "lostGood",
            "gainedGood",
            "both",
            "bothGoodBefore",
            "bothGoodAfter",
        )
    }


def nonloss(a, b):
    return None if a is None or b is None else b >= a


def paired(rows, arm="E", *, bootstrap=True):
    baseline = [r["arms"]["D"] for r in rows]
    candidate = [r["arms"][arm] for r in rows]
    weak = [r["weak"] for r in rows]
    before = means(baseline, weak)
    after = means(candidate, weak)
    require(
        before["positive"] == after["positive"] and before["negative"] == after["negative"],
        "Changed denominators",
    )
    criteria = {k: nonloss(before[k], after[k]) for k in ("recall", "agreement5", "joint5", "weakRecall")}
    criteria["fpr"] = after["fpr"] < before["fpr"] if before["negative"] else None
    criteria["primary"] = all(criteria[k] is True for k in ("fpr", "recall", "agreement5", "joint5"))
    criteria["withWeak"] = criteria["primary"] and criteria["weakRecall"] is True
    decisions = Counter(r["checks"][arm]["decision"] for r in rows)
    unresolved = [r for r in rows if r["checks"][arm]["decision"] == "review"]
    groups = {(r["group"], r["sample"]) for r in rows}

    def runs(positive):
        return len({(r["group"], r["sample"]) for r in rows if r["label"]["positive"] == positive})

    return dict(
        runs=len(groups),
        positiveRuns=runs(True),
        negativeRuns=runs(False),
        channels=len({(r["group"], r["target"], r["channel"]) for r in rows}),
        before=before,
        after=after,
        criteria=criteria,
        moves=moves(baseline, candidate),
        decisions=dict(decisions),
        reviewStatus=dict(Counter(r["arms"][arm]["status"] for r in unresolved)),
        intervals=intervals(rows, arm) if bootstrap and len(groups) > 1 else {},
    )


def summaries(rows, arm):
    balanced = [r for r in rows if r["balanced"]]
    groups = defaultdict(list)
    for r in rows:
        groups[r["group"]].append(r)

    def brief(items):
        return paired(items, arm, bootstrap=False)

    return {
        "balanced": paired(balanced, arm),
        "natural": paired(rows, arm),
        "nonflat": brief([r for r in rows if not r["flat"]]),
        "balancedNonflat": brief([r for r in balanced if not r["flat"]]),
        "weak": brief([r for r in rows if r["weak"]]),
        "stableWeak": brief([r for r in rows if r["stableWeak"]]),
        "balancedWeak": brief([r for r in balanced if r["weak"]]),
        "byDocument": {
            k: {"balanced": brief([r for r in items if r["balanced"]]), "natural": brief(items)}
            for k, items in groups.items()
        },
    }
