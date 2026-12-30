"""Compare every released indication to the measured peak and immutable evidence rows."""

from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import asdict

from ..interference import assurance, evaluate
from ..mrm.source import require
from . import cohort, metrics, policy, reference, release, review, run


def equal(a, b, which):
    require(a == b, f"Changed {which}")


def verify_chain(root, stage):
    previous = None
    summaries = {}
    versions = {}
    for batch in ("frozen", "profiles", "guarded", "release", "review"):
        meta, rows = assurance.read_group(root / batch, stage)
        equal(meta["stage"], stage, "stage")
        if previous is not None:
            equal(meta["parent"], previous["rowsDigest"], "evidence link")
            equal(meta["parentLock"], previous["lock"], "version link")
        previous = meta
        summaries[batch] = meta
        versions[batch] = rows
    original = summaries["frozen"]
    cases, audit, tags = cohort.load(stage)
    equal(run.preflight(cases, audit, tags), original["admission"], "admission")
    label_by_channel = Counter()
    for c, first, second, interim, fourth, third in zip(cases, *versions.values(), strict=True):
        equal(c.identity, first["id"], "case key")
        equal(asdict(c.label), first["label"], "original labels")
        equal(first["center"], c.signal.center, "independent center")
        for label, value in tags[c.identity].items():
            equal(first[label], value, "subgroup")
        if first["balanced"]:
            label_by_channel[(c.group, c.target, c.transition)] += 1 if c.label.positive else -1
        assurance.physical(c.signal, first["peak"])
        for row in (second, interim, fourth, third):
            for key, value in first.items():
                if key not in ("checks", "arms"):
                    equal(row[key], value, "original measurement")
        equal(second["profile"], third["profile"], "G evidence")
        for field in ("checks", "arms"):
            for key, value in fourth[field].items():
                equal(value, third[field][key], "K result")
            for key, value in interim[field].items():
                equal(value, third[field][key], "protected result")
        equal(evaluate.grade(first["label"], first["peak"]), first["arms"]["D"], "reference score")
        for arm in (*run.ARMS, *reference.ARMS, *policy.ARMS, *release.ARMS, *review.ARMS):
            action = third["checks"][arm]["decision"]
            require(action in ("suppress", "review", "retain", "absent"), "Unknown decision")
            peak = None if action == "suppress" else first["peak"]
            equal(evaluate.grade(first["label"], peak), third["arms"][arm], "paired grade " + arm)
            if arm in first["checks"]:
                equal(first["checks"][arm], third["checks"][arm], "initial decision")
            if arm in second["checks"]:
                equal(second["checks"][arm], third["checks"][arm], "profile decision")
    require(not any(label_by_channel.values()), "Imbalanced within-channel sample")
    for summary in summaries.values():
        for arm, record in summary["results"].items():
            for name in ["balanced", "natural"]:
                subset = [r for r in rows if name == "natural" or r["balanced"]]
                fresh = metrics.paired(subset, arm, bootstrap=False)
                equal({**record[name], "intervals": {}}, fresh, "statistics")
    return original["admission"]["n"]


def compare_replay(before, after, stage):
    for key in ("frozen", "profiles", "guarded", "release", "review"):
        old, _ = assurance.read_group(before / key, stage)
        current, _ = assurance.read_group(after / key, stage)
        for field in ("results", "admission", "profileManifest", "rowsDigest", "coverage", "context"):
            equal(old.get(field), current.get(field), f"{stage} {key} {field}")


if __name__ == "__main__":
    from pathlib import Path

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("stages", nargs="+")
    args = parser.parse_args()
    for group in args.stages:
        n = verify_chain(args.out, group)
        if args.previous:
            compare_replay(args.previous, args.out, group)
        print(group, n, "verified", flush=True)
