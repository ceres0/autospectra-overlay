"""Secondary G trial. Additional inputs come ONLY from already held-out calibration runs."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from collections import defaultdict
from pathlib import Path

from ..interference import assurance, corpus, evaluate, last
from ..mrm.baseline import ROOT
from ..mrm.source import digest, require, sha
from . import cohort, metrics, run, source
from .cache import unpack_document
from .mixed import channels as read_transitions

HOME = Path(__file__).parent
LOCK = HOME / "lock-g.json"
ARMS = ("G", "EG", "FG")


def manifest():
    paths = [HOME / "reference.py", HOME / "reference.mjs", ROOT / "src/engine/referenceProfile.ts"]
    return dict(
        active="G",
        inputs="E",
        files={**run.hashes(), **{p.relative_to(ROOT).as_posix(): sha(p.read_bytes()) for p in paths}},
    )


def verify():
    require(json.loads(LOCK.read_text()) == manifest(), "Changed profile method")


def controls(stage):
    """Separate control pool. Never use label selection from an evaluation injection."""
    profiles = defaultdict(list)
    inputs = []
    names = [k for k in last.FILES if k.startswith("lipid")] if stage == "lipid" else source.keys(stage)
    for name in names:
        path = last.verified(name) if stage == "lipid" else source.verified(name)
        doc, runs = unpack_document(path)
        refs = list(runs)[:3] if stage == "lipid" else cohort.calibration(list(runs))
        tol = float(doc.find(".//transition_instrument").get("mz_match_tolerance"))
        channels = list(last.calibrated(read_transitions(doc), refs))
        for rep in refs:
            idx = list(runs).index(rep) + 1
            series = sorted(runs[rep], key=lambda t: t.precursor)
            masses = [t.precursor for t in series]
            matched = defaultdict(list)
            for ch in channels:
                reason, label = corpus.manual(ch.peaks.get(rep))
                if reason:
                    continue
                issue, v = cohort.locate(ch, series, masses, tol)
                if issue:
                    continue
                reason, s = corpus.assign(ch, [v], tol, ch.expected)
                if reason:
                    continue
                matched[(v.group, v.index)].append(((name, ch.number, ch.index), label.positive, s))
            for group in matched.values():
                if len(group) != 1:
                    continue
                ((key, retained, sig),) = group
                profiles[key].append((retained, sig))
                inputs.append([key, idx, retained, corpus.signal_hash(sig).hex()])
    return profiles, inputs


def trace(sig):
    return [sig.x.tolist(), sig.y.tolist()]


def forecast(cases, peaks, profiles):
    output = []
    for start in range(0, len(cases), 256):
        keys = {}
        groups = []
        queries = []
        for c, peak in zip(cases[start : start + 256], peaks[start : start + 256], strict=True):
            key = (c.group, c.target, c.transition)
            if key not in keys:
                keys[key] = len(groups)
                pool = profiles.get(key, [])
                groups.append([[trace(s) for flag, s in pool if flag == role] for role in (True, False)])
            queries.append([trace(c.signal), c.signal.center, peak["rt"] if peak else None, keys[key]])
        result = subprocess.run(
            ["node", str(HOME / "reference.mjs")],
            cwd=ROOT,
            text=True,
            capture_output=True,
            timeout=300,
            env={"PATH": os.environ["PATH"]},
            input=json.dumps(
                dict(profiles=groups, queries=queries), allow_nan=False, separators=(",", ":")
            ),
        )
        require(result.returncode == 0, "Profile calculation failed")
        batch = json.loads(result.stdout)
        require(len(batch) == len(queries), "Missing comparisons")
        output.extend(batch)
    return output


def combine(rows, profiles):
    for row, ref in zip(rows, profiles, strict=True):
        veto = ref["decision"] in ("like-removed", "repeated")
        checks = {**row["checks"]}
        grades = {**row["arms"]}
        for arm in ARMS:
            original = arm[:-1]
            action = checks[original]["decision"] if original else ("retain" if row["peak"] else "absent")
            decision = "suppress" if veto else action
            checks[arm] = {"decision": decision}
            grades[arm] = evaluate.grade(row["label"], None if decision == "suppress" else row["peak"])
        yield {**row, "checks": checks, "arms": grades, "profile": ref}


def coverage(rows):
    reported = [r for r in rows if r["peak"]]
    eligible = [r for r in reported if r["profile"]["decision"] != "insufficient"]
    return dict(
        reported=len(reported),
        usable=len(eligible),
        beforeFP=sum(r["arms"]["D"]["status"] == "spurious" for r in reported),
        usableFP=sum(r["arms"]["D"]["status"] == "spurious" for r in eligible),
        both=sum(bool(r["profile"]["usableRetained"]) for r in eligible),
        repeated=sum(r["profile"]["decision"] == "repeated" for r in eligible),
        likeRemoved=sum(r["profile"]["decision"] == "like-removed" for r in eligible),
    )


def measure(stage, base, dest):
    verify()
    original, rows = assurance.read_group(base, stage)
    require(run.verify(stage) == original["lock"], "Unexpected baseline lock")
    cases, audit, tags = cohort.load(stage)
    require(run.preflight(cases, audit, tags) == original["admission"], "Changed samples or partition")
    require(
        all(c.identity == r["id"] for c, r in zip(cases, rows, strict=True)), "Changed measurement keys"
    )
    profiles, inputs = controls(stage)
    held = {(k[0], idx) for k, idx, _, _ in inputs}
    require(all((c.group, c.sample) not in held for c in cases), "Reference leaks into evaluation")
    folder = dest / stage
    folder.mkdir(exist_ok=False, parents=True)
    header = dict(
        parent=original["rowsDigest"],
        parentLock=original["lock"],
        lock=digest(manifest()),
        references=len(inputs),
        profileManifest=digest(inputs),
    )
    run.save(folder / "inputs.json", header)
    answers = forecast(cases, [r["peak"] for r in rows], profiles)
    new = list(combine(rows, answers))
    verify()
    run.write_rows(folder / "rows.ndjson", new)
    meta = dict(
        stage=stage,
        **header,
        rowsDigest=digest(new),
        results={arm: metrics.summaries(new, arm) for arm in ARMS},
        coverage=dict(natural=coverage(new), balanced=coverage([r for r in new if r["balanced"]])),
    )
    run.save(folder / "summary.json", meta)
    print(stage, meta["coverage"], flush=True)
    for name in ARMS:
        for part in ("balanced", "natural"):
            a = meta["results"][name][part]
            print(
                name,
                part,
                a["moves"]["avoidedFP"],
                a["moves"]["lost"],
                a["criteria"]["withWeak"],
                flush=True,
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("lipid", *source.PHASES))
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    a = parser.parse_args()
    measure(a.stage, a.base, a.out)
