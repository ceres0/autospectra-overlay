"""Post-reveal sensitivity to within-channel balancing. No dropped or recomputed predictions."""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from ..interference import assurance, evaluate
from ..mrm.source import require
from . import run


def distribution(values):
    x = np.asarray(values, dtype=float)
    valid = x[np.isfinite(x)]
    return {
        "mean": float(np.mean(valid)) if valid.size else None,
        "bounds": np.quantile(valid, [0.025, 0.5, 0.975]).tolist() if valid.size else None,
        "valid": int(valid.size),
    }


def sensitivity(rows, arm, draws=2000, seed=20261231):
    """Re-draw from exactly the same eligible pool, neither a new blind nor a population CI."""
    groups = defaultdict(lambda: [Counter(), Counter()])
    changed = Counter()
    lost = Counter()
    for r in rows:
        original = r["arms"]["D"]
        current = r["arms"][arm]
        if original == current:
            kind = 0
        elif original["status"] == "spurious" and current["status"] == "rejected":
            kind = 1
        elif original["status"] == "hit" and current["status"] == "miss":
            kind = 2 + int(evaluate.within(original)) + 2 * int(r["weak"])
        else:
            require(
                original["status"] == "wrong" and current["status"] == "miss", "Unexpected new prediction"
            )
            kind = 0
        groups[r["group"], r["target"], r["channel"]][int(r["label"]["positive"])][kind] += 1
        if r["balanced"]:
            if kind == 1:
                changed[r["group"], r["target"]] += 1
            if kind >= 2:
                lost[r["group"], r["target"]] += 1
    result = np.zeros((draws, 6), dtype=np.int64)
    rng = np.random.default_rng(seed)
    size = 0
    channels = 0
    for key in sorted(groups):
        pools = groups[key]
        n = min(c.total() for c in pools)
        if not n:
            continue
        channels += 1
        size += n
        for pool in pools:
            counts = [pool[i] for i in range(6)]
            if pool.total() == n:
                result += counts
            else:
                result += rng.multivariate_hypergeometric(counts, n, size=draws)
    require(2 * size == sum(r["balanced"] for r in rows), "Mismatched draw sizes")
    avoided = result[:, 1]
    losses = result[:, 2:].sum(axis=1)
    return dict(
        pairs=size,
        channels=channels,
        draws=draws,
        seed=seed,
        avoided=distribution(avoided),
        lost=distribution(losses),
        lostGood=distribution(result[:, 3] + result[:, 5]),
        lostWeak=distribution(result[:, 4] + result[:, 5]),
        noLossImproved=float(np.mean((avoided > 0) & (losses == 0))),
        originalAffectedTargets=len(changed),
        largestAvoided=max(changed.values(), default=0),
        reducedWithoutTopTarget=changed.total() - max(changed.values(), default=0),
        originalDamagedTargets=len(lost),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("stages", nargs="+")
    args = parser.parse_args()
    for stage in args.stages:
        _, rows = assurance.read_group(args.out / "review", stage)
        result = {arm: sensitivity(rows, arm) for arm in ["E", "F", "G", "J", "K", "L"]}
        run.save(args.out / "review" / stage / "sampling.json", result)
        print(stage, result["L"], flush=True)
