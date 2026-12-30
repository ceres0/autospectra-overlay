"""Train the post-first-test, pre-transfer candidate on explicitly named development sets only.

Training-only dependency: scikit-learn 1.7.2. No model code or executable state is deserialized.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np

from ..mrm.candidates import bridge
from ..mrm.source import require
from ..mrm.train import export_model
from .evaluate import get_cases

SEED = 97211
DEVELOPMENT = ("hub", "primary", "quality", "fit")
JS = """
import {readFileSync} from 'node:fs'
import {candidates,selectTarget}from './src/engine/targeted.ts'
import {assessInterference} from './src/engine/interference.ts'
import {expandedOptions,shapeFeatures} from './src/engine/transferFeatures.ts'
import {coreWindows,intervalFeatures} from './src/engine/intervalOptions.ts'
const model=JSON.parse(readFileSync('src/engine/mrm-trees.json','utf8'));
const rows=JSON.parse(readFileSync(0,'utf8'));
const result=rows.map(([x,y,time])=>{
 const data=x.map((t,i)=>[t,y[i]]);
 const normal=candidates(data,time);
 const base=selectTarget(normal,model);
 const prior=assessInterference(data,time,base);
 const pool=expandedOptions(data,time,normal);
 const features=shapeFeatures(data,time,pool);
 const list=pool.map((c,i)=>({rt:c.rt,x:features[i]}));
 if(prior.peak||!base.peak)return {list};
 const picked=normal.find(c=>c.apex===base.peak.apex);
 const options=coreWindows(data,picked);
 return {list,rt:picked.rt, index:base.peak.index,
   // Supply features rounded to inference precision, with no identities or references.
   windows:options.map((w,i)=>({area:w.area,x:intervalFeatures(picked,options,i).map(Math.fround)}))};
});
process.stdout.write(JSON.stringify(result));
"""


def match(t, rt):
    return t.positive and abs(t.rt - rt) <= 0.1 + 1e-12 and (t.lo is None or t.lo < rt < t.hi)


def build():
    xs, ys, eligible, folds = [], [], [], []
    windows, errors, wfolds, base = [], [], [], []
    counts = {}
    for tag in DEVELOPMENT:
        cases, _ = get_cases(tag)
        n, w = len(xs), len(windows)
        for i in range(0, len(cases), 64):
            block = cases[i : i + 64]
            result = bridge([c.signal for c in block], JS)
            for c, r in zip(block, result, strict=True):
                fold = int(hashlib.sha256(f"{c.group}-{c.target}".encode()).hexdigest()[:12], 16) % 4
                t = c.label
                possible = [j for j, p in enumerate(r["list"]) if match(t, p["rt"])]
                winner = min(possible, key=lambda j: abs(t.rt - r["list"][j]["rt"]), default=None)
                for j, p in enumerate(r["list"]):
                    xs.append(p["x"])
                    ys.append(int(j == winner))
                    folds.append(fold)
                    # A QC failure alone does not establish the absence of a peak.
                    eligible.append(t.origin != "quality" or t.positive)
                if "windows" in r and match(t, r["rt"]):
                    windows.append(np.asarray([item["x"] for item in r["windows"]], dtype="float32"))
                    errors.append([item["area"] / t.area - 1 for item in r["windows"]])
                    wfolds.append(fold)
                    base.append(r["index"])
        counts[tag] = [len(xs) - n, len(windows) - w]
        print(tag, counts[tag], flush=True)
    return dict(
        x=np.asarray(xs, dtype="float32"),
        y=np.array(ys),
        include=np.array(eligible),
        folds=np.array(folds),
        windows=np.stack(windows),
        errors=np.array(errors),
        wfolds=np.array(wfolds),
        base=np.array(base),
    ), counts


def classifier():
    from sklearn.ensemble import GradientBoostingClassifier

    return GradientBoostingClassifier(
        n_estimators=95,
        learning_rate=0.08,
        subsample=0.9,
        max_features=0.48,
        max_depth=3,
        min_samples_leaf=22,
        random_state=SEED,
    )


def fit_windows(x, e):
    from sklearn.ensemble import HistGradientBoostingRegressor

    target = 0.5 * np.exp(-np.abs(e) / 0.065) + 0.5 * (np.abs(e) <= 0.05)
    return HistGradientBoostingRegressor(
        max_iter=110,
        max_depth=4,
        max_leaf_nodes=14,
        learning_rate=0.085,
        min_samples_leaf=55,
        early_stopping=False,
        l2_regularization=1.5,
        random_state=SEED,
    ).fit(x.reshape(-1, x.shape[-1]), target.ravel())


def serialize(model):
    # Node names are specific to the pinned scikit-learn release.
    trees = []
    for (learner,) in model._predictors:
        tree = []
        for node in learner.nodes:
            if node["is_leaf"]:
                tree.append([float(node["value"])])
            else:
                tree.append(
                    [
                        int(node["feature_idx"]),
                        float(node["num_threshold"]),
                        int(node["left"]),
                        int(node["right"]),
                    ]
                )
        trees.append(tree)
    return dict(
        initial=float(model._baseline_prediction[0, 0]), features=int(model.n_features_in_), trees=trees
    )


def train(out, fold_validation=False):
    require(not out.exists(), "Use a new directory")
    out.mkdir(mode=0o700, parents=True)
    data, counts = build()
    require(np.isfinite(data["x"]).all() and np.isfinite(data["windows"]).all(), "Invalid features")

    def emit(name, obj):
        (out / name).write_text(json.dumps(obj, separators=(",", ":"), allow_nan=False) + "\n")

    x, y, eligible = data["x"], data["y"], data["include"]
    xw, err = data["windows"], data["errors"]
    w = fit_windows(xw, err)
    emit("mrm-window.json", serialize(w))
    model = classifier().fit(x[eligible], y[eligible])
    emit("mrm-drift.json", export_model(model, True))
    check = {"counts": counts, "rankTraining": int(eligible.sum()), "intervalTraining": len(xw)}
    if fold_validation:
        oof = np.zeros(len(x))
        scores = np.empty_like(err)
        for j in range(4):
            test = data["folds"] == j
            tr = ~test & eligible
            oof[test] = classifier().fit(x[tr], y[tr]).predict_proba(x[test])[:, 1]
            val = data["wfolds"] == j
            interval = fit_windows(xw[~val], err[~val])
            scores[val] = interval.predict(xw[val].reshape(-1, xw.shape[-1])).reshape(-1, 21)
            print("Held out target fold", j, flush=True)
        check["rankOofBrier"] = float(np.mean((oof[eligible] - y[eligible]) ** 2))
        best = scores.argmax(1)
        idx = np.arange(len(scores))
        base = data["base"]
        change = np.abs((err[idx, best] + 1) / (err[idx, base] + 1) - 1)
        use = (scores[idx, best] - scores[idx, base] >= 0.1) & (change >= 0.01) & (change <= 0.5)
        check["intervalOof5"] = int(np.sum(np.abs(err[idx, np.where(use, best, base)]) <= 0.05))
    emit("training.json", check)
    return check


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--fold-validation", action="store_true")
    args = parser.parse_args()
    print(train(args.out, args.fold_validation))
