"""Build the review sorter from held-out development predictions, never in-sample estimates."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from . import metrics
from .candidates import bridge
from .corpus import load
from .source import require
from .train import SEED, describe_window, export_model, oof


def training_set(cases, peaks, picks):
    inputs, correct = [], []
    for case, options, pred in zip(cases, peaks, picks, strict=True):
        if not pred or pred["p"] < 0.45:
            continue
        choice = next(p for p in options if p["rt"] == pred["rt"])
        areas = np.array([w["area"] for w in choice["windows"]])
        deviation = np.abs(areas / pred["area"] - 1)
        inputs.append(
            [
                pred["p"],
                *np.quantile(deviation, [0.25, 0.5, 0.75, 1.0]),
                *describe_window(choice, pred["index"]),
            ]
        )
        hit = metrics.match(case.truth, [pred["rt"]])
        correct.append(int(hit and abs(pred["area"] / case.truth.area - 1) <= 0.05 + 1e-12))
    return np.asarray(inputs), np.asarray(correct)


def train(out):
    from sklearn.ensemble import GradientBoostingClassifier

    require(not out.exists(), "Use a new file")
    cases, _ = load("fit")
    peaks = bridge([c.signal for c in cases])
    picks = oof(cases, peaks)
    x, y = training_set(cases, peaks, picks)
    model = GradientBoostingClassifier(
        n_estimators=95,
        max_depth=3,
        min_samples_leaf=25,
        max_features=0.42,
        subsample=0.9,
        learning_rate=0.07,
        random_state=SEED,
    ).fit(x, y)
    out.write_text(json.dumps(export_model(model, True), separators=(",", ":"), allow_nan=False) + "\n")
    print("Training rows and correct predictions", len(y), int(y.sum()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    train(parser.parse_args().out)
