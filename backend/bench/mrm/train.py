"""Fit auditable decision trees on the fixed development partition only.

Training-only dependency: scikit-learn 1.7.2. No pickle files are exported or loaded.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np

from . import metrics
from .candidates import bridge
from .corpus import load

SEED = 3127
RULE_WINDOW = 10


def best_label(case, candidates):
    ref = case.truth
    good = [i for i, c in enumerate(candidates) if metrics.match(ref, [c["rt"]])]
    return min(good, key=lambda i: abs(candidates[i]["rt"] - ref.rt), default=None)


def describe_window(candidate, idx):
    w = candidate["windows"][idx]
    p = candidate["prominence"]
    ref = candidate["windows"][candidate["anchor"]]
    area = max(1e-15, ref["area"])
    span = ref["end"] - ref["start"]
    return [
        *candidate["features"],
        idx // 3,
        idx % 3,
        w["area"] / area,
        (w["end"] - w["start"]) / span,
        (candidate["rt"] - w["start"]) / span,
        (w["end"] - candidate["rt"]) / span,
        (w["leftY"] - w["rightY"]) / p,
        (w["leftY"] - ref["leftY"]) / p,
        (w["rightY"] - ref["rightY"]) / p,
        *[min(20, w["area"] / max(v["area"], area * 1e-9)) for v in candidate["windows"]],
    ]


def examples(cases, all_peaks, indices):
    x = []
    y = []
    X = []
    loss = []
    for i in indices:
        peaks = all_peaks[i]
        truth = best_label(cases[i], peaks)
        for j, c in enumerate(peaks):
            x.append(c["features"])
            y.append(int(j == truth))
            if j == truth:
                for k, w in enumerate(c["windows"]):
                    X.append(describe_window(c, k))
                    # Capped loss gives the largest reward to a physically integrated
                    # window within tolerance, without learning a multiplier for areas.
                    err = abs(w["area"] / cases[i].truth.area - 1)
                    loss.append(np.exp(-err / 0.065))
    return np.array(x), np.array(y), np.array(X), np.array(loss)


def fit_models(cases, candidates, indices, *, refined=True):
    from sklearn.ensemble import GradientBoostingClassifier, GradientBoostingRegressor

    x, y, windows, values = examples(cases, candidates, indices)
    if refined:
        values = 0.5 * values + 0.5 * (values >= np.exp(-0.05 / 0.065))
    classify = GradientBoostingClassifier(
        n_estimators=155 if refined else 100,
        max_depth=4 if refined else 3,
        min_samples_leaf=20,
        max_features=0.52 if refined else 0.58,
        random_state=SEED,
        learning_rate=0.055 if refined else 0.075,
        subsample=0.86 if refined else 0.9,
    ).fit(x, y)
    quality = GradientBoostingRegressor(
        n_estimators=160 if refined else 125,
        max_depth=4,
        min_samples_leaf=30 if refined else 35,
        max_features=0.32 if refined else 0.36,
        random_state=SEED,
        learning_rate=0.075,
        subsample=0.9,
    ).fit(windows, values)
    return classify, quality


def report_classifier(cases, candidates, indices):
    """Candidate-level reportability. Unknown reviews must not turn into negatives."""
    from sklearn.ensemble import GradientBoostingClassifier

    x, y = [], []
    for i in indices:
        t = cases[i].truth
        if t.report not in (0, 2) or (t.report == 2 and not t.has_review_interval):
            continue
        for c in candidates[i]:
            x.append(c["features"])
            y.append(int(t.reviewed_at(c["rt"])))
    return GradientBoostingClassifier(
        n_estimators=95,
        max_depth=3,
        min_samples_leaf=18,
        max_features=0.55,
        subsample=0.9,
        learning_rate=0.08,
        random_state=SEED,
    ).fit(x, y)


def forecast(models, candidates, indices):
    classify, quality = models
    items = [(i, p) for i in indices for p in candidates[i]]
    if not items:
        return {i: None for i in indices}
    probabilities = classify.predict_proba([p["features"] for i, p in items])[:, 1]
    chosen = {}
    for (i, p), pr in zip(items, probabilities, strict=True):
        if i not in chosen or pr > chosen[i][1]:
            chosen[i] = (p, pr)
    layouts = [describe_window(c, k) for c, _ in chosen.values() for k in range(len(c["windows"]))]
    window_scores = iter(quality.predict(layouts))
    results = {i: None for i in indices}
    for i, (c, pr) in chosen.items():
        ws = [next(window_scores) for _ in c["windows"]]
        best = max(
            (k for k, w in enumerate(c["windows"]) if w["area"] > 0), key=ws.__getitem__, default=None
        )
        if best is None:
            continue
        results[i] = dict(
            p=float(pr),
            rt=c["rt"],
            area=c["windows"][best]["area"],
            index=best,
            alt=c["windows"][RULE_WINDOW]["area"],
        )
    return results


def export_model(model, classifier):
    if classifier:
        p = model.init_.class_prior_[1]
        initial = math.log(p / (1 - p))
    else:
        initial = float(model.init_.constant_[0, 0])
    trees = []
    for (single,) in model.estimators_:
        tree = single.tree_
        nodes = []
        for i in range(tree.node_count):
            if tree.children_left[i] < 0:
                nodes.append([float(tree.value[i, 0, 0] * model.learning_rate)])
            else:
                nodes.append(
                    [
                        int(tree.feature[i]),
                        float(tree.threshold[i]),
                        int(tree.children_left[i]),
                        int(tree.children_right[i]),
                    ]
                )
        trees.append(nodes)
    return dict(initial=initial, trees=trees, features=int(model.n_features_in_))


def oof(cases, all_peaks, *, refined=True):
    # All levels and both MS methods of a given solvent are kept together.
    oof = {}
    for solvent in sorted({c.group[1] for c in cases}):
        train = [i for i, c in enumerate(cases) if c.group[1] != solvent]
        val = [i for i, c in enumerate(cases) if c.group[1] == solvent]
        models = fit_models(cases, all_peaks, train, refined=refined)
        oof.update(forecast(models, all_peaks, val))
        print("Held out one solvent", len(val), flush=True)
    return [oof[i] for i in range(len(cases))]


def grid(cases, picks):
    rows = []
    for cut in [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.60, 0.65, 0.7, 0.75, 0.8]:
        guesses = [(r["rt"], r["area"]) if r and r["p"] >= cut else None for r in picks]
        rows.append({"threshold": cut, **metrics.counts(zip(cases, guesses, strict=True))})
    return rows


def train(out, root=None, *, refined=True):
    cases, _ = load("fit", **({"root": root} if root else {}))
    all_peaks = bridge([c.signal for c in cases])
    picks = oof(cases, all_peaks, refined=refined)
    scores = grid(cases, picks)
    cut = 0.45 if refined else max(scores, key=lambda row: row["accuracy"])["threshold"]
    models = fit_models(cases, all_peaks, range(len(cases)), refined=refined)
    exported = dict(
        version=1, threshold=cut, peak=export_model(models[0], True), window=export_model(models[1], False)
    )
    if refined:
        quality = report_classifier(cases, all_peaks, range(len(cases)))
        exported["report"] = dict(threshold=0.4, model=export_model(quality, True))
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    (out / "trees.json").write_text(json.dumps(exported, separators=(",", ":"), allow_nan=False) + "\n")
    (out / "groups.json").write_text(json.dumps(scores, indent=2))
    return exported


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--first", action="store_true", help="Reproduce the initial candidate")
    args = parser.parse_args()
    print("Selected threshold", train(args.out, refined=not args.first)["threshold"])
