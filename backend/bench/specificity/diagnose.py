"""Post-hoc audit of the previous 43 false reports. Never imported by measurement code."""

from __future__ import annotations

import argparse
import csv
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from ..interference import assurance, compare, evaluate, last
from ..mrm.source import digest, require
from . import run

OLD = "a53c16d1550cb6358cbb7a3f2f38ffb272f6a5229a69b2f1f070cbb453321d78"


def phenotype(positive_points, e):
    # Mutually exclusive descriptive bins. This is not the decision tree.
    if positive_points == 1:
        return "one"
    if positive_points <= 3:
        return "twoThree"
    if e["offsetMinutes"] > 0.1 and (e["localContrast"] or 0) >= 30:
        return "strongOffset"
    if e["support"] <= 2:
        return "fragmented"
    if e["offsetMinutes"] > 0.1:
        return "offset"
    return "near"


def original(cases, previous=None):
    if previous:
        m, rows = assurance.read_group(previous, "lipid")
        require(m["rowsDigest"] == OLD, "Different last-round evidence")
        return rows
    return list(compare.rows(cases, compare.forecast([c.signal for c in cases])))


def identify(rows, cases, historical):
    matched = defaultdict(list)
    siblings = defaultdict(list)
    for r in rows:
        if r["label"]["positive"]:
            matched[(r["group"], r["target"], r["channel"])].append(r)
            siblings[(r["group"], r["sample"], r["target"])].append(r)
    fp = []
    for c, r, prev in zip(cases, rows, historical, strict=True):
        require(
            c.identity == r["id"] == prev["id"] and prev["label"] == r["label"], "Changed historical case"
        )
        assurance.compare_values(prev["arms"]["combined"], r["arms"]["D"])
        assurance.compare_values(compare.peak(prev, "combined"), r["peak"])
        states = {
            a: prev["arms"][a]["status"] == "spurious"
            for a in ("standard", "first", "second", "third", "combined")
        }
        require(len(set(states.values())) == 1, "Changed previous false positive set")
        if not states["combined"]:
            continue
        peak = r["peak"]
        e = r["checks"]["E"]["evidence"]
        y = c.signal.y
        positives = matched[(c.group, c.target, c.transition)]
        peers = siblings[(c.group, c.sample, c.target)]
        controls = [q for q in positives if q["arms"]["D"]["status"] == "hit"]
        # Select a comparison trace without consulting its intensity or error magnitude.
        control = min(controls, key=lambda q: (abs(q["sample"] - c.sample), q["sample"]), default=None)
        multiple = sum(evaluate.grade(q["label"], peak)["status"] == "hit" for q in peers)
        ref = float(np.median([q["label"]["area"] for q in positives])) if positives else None
        nonzero = int(np.sum(y > 0))
        suspect = dict(
            id=c.identity,
            phenotype=phenotype(nonzero, e),
            document=c.group,
            sample=c.sample,
            target=c.target,
            channel=c.transition,
            center=c.signal.center,
            rt=peak["rt"],
            area=peak["integral"]["area"],
            start=peak["integral"]["start"],
            end=peak["integral"]["end"],
            previous=prev["change"]["action"],
            oldQuality=prev["standard"]["quality"]["score"],
            oldRecommend=prev["standard"]["quality"]["recommend"],
            oldScore=prev["standard"]["score"],
            warnings="|".join(prev["standard"]["warnings"]),
            points=len(y),
            positivePoints=nonzero,
            zeroFraction=float(np.mean(y == 0)),
            legacySNR=peak["signalToNoise"],
            **e,
            matchedPositive=len(positives),
            matchedHit=len(controls),
            positiveMedianRatio=peak["integral"]["area"] / ref if ref else None,
            otherPositive=len(peers),
            alsoInOtherWindow=multiple,
            comparisonId=control["id"] if control else None,
            E=r["checks"]["E"]["decision"],
            reason=r["checks"]["E"]["reason"],
            F=r["checks"]["F"]["decision"],
            **r["checks"]["F"]["peers"],
        )
        fp.append(suspect)
    require(len(fp) == 43, "Unexpected number of prior false positives")
    return fp


def ablate(rows, cases):
    def probe(c, r):
        v = c.signal.y
        e = r["checks"]["E"]["evidence"]
        return dict(
            single=np.sum(v > 0) == 1,
            sparse=np.sum(v > 0) <= 3,
            zero80=np.mean(v == 0) >= 0.8,
            zeroCurvature=e["zeroCurvature"],
            away=e["offsetMinutes"] > 0.1,
            short=e["support"] <= 2,
            lowQuality=(e["quality"] or 0) < 0.4 if e["quality"] is not None else False,
            E=r["checks"]["E"]["decision"] == "suppress",
            F=r["checks"]["F"]["decision"] == "suppress",
            reviewAsAbsent=r["checks"]["E"]["decision"] in ("review", "suppress"),
        )

    counts = defaultdict(Counter)
    for c, r in zip(cases, rows, strict=True):
        if r["peak"] is None:
            continue
        for key, removed in probe(c, r).items():
            if not removed:
                continue
            status = r["arms"]["D"]["status"]
            counts[key][status] += 1
            counts[key]["within5"] += int(evaluate.within(r["arms"]["D"]))
            counts[key]["weakHit"] += int(r["weak"] and status == "hit")
    return counts


def audit(folder, previous=None):
    cases, _ = last.load("lipid")
    _, rows = assurance.read_group(folder, "lipid")
    history = original(cases, previous)
    fp = identify(rows, cases, history)
    summary = dict(
        baseline=digest(history),
        sampleIds=digest(sorted(item["id"] for item in fp)),
        evidence=digest(fp),
        runs=len({(item["document"], item["sample"]) for item in fp}),
        targets=len({(item["document"], item["sample"], item["target"]) for item in fp}),
        bins=dict(Counter(item["phenotype"] for item in fp)),
        ablation=ablate(rows, cases),
    )
    out = folder / "lipid"
    run.save(out / "diagnostic.json", summary)
    run.write_rows(out / "false-reports.ndjson", fp)
    with (out / "false-reports.csv").open("x", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fp[0].keys())
        w.writeheader()
        w.writerows(fp)
    return summary


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", required=True, type=Path)
    p.add_argument("--previous", type=Path)
    args = p.parse_args()
    print(audit(args.out, args.previous))
