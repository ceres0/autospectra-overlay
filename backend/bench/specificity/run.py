"""Frozen, paired E versus D evaluation. Load and sign the sampling plan before measurement."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from dataclasses import asdict
from pathlib import Path

from ..interference import assurance, compare, corpus, evaluate
from ..mrm.baseline import ROOT
from ..mrm.source import digest, require, sha
from . import cohort, metrics, peers, source

HOME = Path(__file__).parent
ENGINE = HOME / "measure.mjs"
LOCK = HOME / "lock-e.json"
ARMS = ("E", "F")


def hashes():
    base = compare.hashes()
    original = json.loads((HOME.parent / "interference/lock-final.json").read_text())["files"]
    require(base == original, "D code or parameters changed")
    paths = [
        ROOT / "src/engine/specificity.ts",
        ROOT / "src/engine/companionPeaks.ts",
        HOME.parent / "interference/assurance.py",
        HOME.parent / "mrm/source.py",
        HOME.parent / "mrm/baseline.py",
        *(
            HOME / n
            for n in (
                "__init__.py",
                "cache.py",
                "mixed.py",
                "cohort.py",
                "source.py",
                "peers.py",
                "metrics.py",
                "run.py",
                "measure.mjs",
            )
        ),
    ]
    return {**base, **{p.relative_to(ROOT).as_posix(): sha(p.read_bytes()) for p in paths}}


def manifest():
    return dict(
        baseline="f2153519afb35e82aa811eb97b9be17363edf763",
        active="E",
        files=hashes(),
        sources=digest(
            {k: {f: v for f, v in info.items() if f != "sha256"} for k, info in source.INDEX.items()}
        ),
        archives={k: info["sha256"] for k, info in source.INDEX.items()},
    )


def verify(stage=None):
    current = manifest()
    require(json.loads(LOCK.read_text()) == current, "Measurement code or source manifest changed")
    if stage is None:
        return
    names = [] if stage == "lipid" else source.keys(stage)
    inputs = {k: current["archives"][k] for k in names}
    require(all(inputs.values()), "Archive hash required before measuring this stage")
    return digest({**current, "stage": stage, "archives": inputs})


def forecast(signals, *, engine=ENGINE):
    results = []
    for i in range(0, len(signals), 256):
        items = [[s.x.tolist(), s.y.tolist(), s.center] for s in signals[i : i + 256]]
        p = subprocess.run(
            ["node", str(engine)],
            cwd=ROOT,
            env={"PATH": os.environ["PATH"]},
            capture_output=True,
            timeout=300,
            text=True,
            input=json.dumps(items, separators=(",", ":"), allow_nan=False),
        )
        require(p.returncode == 0, "Local measurement failed")
        rows = json.loads(p.stdout)
        require(len(items) == len(rows), "Missing forecasts")
        results.extend(rows)
    return results


def compact(signal, p):
    return dict(center=signal.center, rt=p["peak"]["rt"] if p["peak"] else None, check=p["check"])


def contextual(cases, predictions):
    sizes = []
    seen = set()
    for links, signals, stamp in peers.grouped(cases):
        # Reuse forecasts only for identical data and a matching prior. Otherwise
        # compute every extra observation, including unmarked and automatic channels.
        available = {
            (corpus.signal_hash(cases[i].signal), cases[i].signal.center): predictions[i] for i in links
        }
        tokens = [(corpus.signal_hash(s), s.center) for s in signals]
        missing = [i for i, token in enumerate(tokens) if token not in available]
        for i, p in zip(missing, forecast([signals[i] for i in missing]), strict=True):
            available[tokens[i]] = p
        payload = dict(
            items=[[compact(cases[i].signal, predictions[i]), indexes] for i, indexes in links.items()],
            peers=[compact(s, available[token]) for s, token in zip(signals, tokens, strict=True)],
        )
        proc = subprocess.run(
            ["node", str(ENGINE), "--compare"],
            cwd=ROOT,
            env={"PATH": os.environ["PATH"]},
            capture_output=True,
            timeout=300,
            text=True,
            input=json.dumps(payload, separators=(",", ":"), allow_nan=False),
        )
        require(proc.returncode == 0, "Failed peer comparison")
        for i, decision in zip(links, json.loads(proc.stdout), strict=True):
            require(i not in seen, "Repeated peer decision")
            predictions[i]["peers"] = decision
            seen.add(i)
        sizes.append((len(links), len(signals), len(missing), stamp, digest(links)))
    require(len(seen) == len(cases), "Missing companion report")
    return dict(extra=sum(i[2] for i in sizes), digest=digest(sizes))


def score(cases, tags, predictions):
    for c, p in zip(cases, predictions, strict=True):
        peak = p["peak"]
        assurance.physical(c.signal, peak)
        label = asdict(c.label)
        grade = evaluate.grade(label, peak)
        check = p["check"]
        require((check["decision"] == "absent") == (peak is None), "Lost original candidate")
        action = check["decision"]
        require(action in ("suppress", "review", "retain", "absent"), "Unknown noise decision")
        # Deferred reviews keep their original grade, even for negative references.
        arm = evaluate.grade(label, None if action == "suppress" else peak)
        context = p["peers"]
        joint = "suppress" if context["conflict"] else action
        combined = evaluate.grade(label, None if joint == "suppress" else peak)
        yield dict(
            id=c.identity,
            group=c.group,
            sample=c.sample,
            target=c.target,
            channel=c.transition,
            center=c.signal.center,
            label=label,
            peak=peak,
            action=p["action"],
            checks={"E": check, "F": {"decision": joint, "peers": context}},
            arms={"D": grade, "E": arm, "F": combined},
            **tags[c.identity],
        )


def save(path, data):
    with path.open("x", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False, allow_nan=False)
        f.write("\n")


def write_rows(path, rows):
    with path.open("x", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n")


def preflight(cases, audit, tags):
    selected = [c.identity for c in cases if tags[c.identity]["balanced"]]
    return dict(
        admission=audit,
        n=len(cases),
        matched=len(selected),
        matchedDigest=digest(selected),
        cohortDigest=digest([[c.identity, asdict(c.label), tags[c.identity]] for c in cases]),
    )


def run(stage, out):
    signature = verify(stage)
    if stage != "lipid":
        source.disjoint(through=stage)
    cases, audit, tags = cohort.load(stage)
    path = out / stage
    path.mkdir(parents=True, exist_ok=False)
    check = preflight(cases, audit, tags)
    save(path / "admission.json", check)
    print(f"{stage}: {len(cases)} eligible, {check['matched']} matched", flush=True)
    predictions = forecast([c.signal for c in cases])
    context = contextual(cases, predictions)
    rows = list(score(cases, tags, predictions))
    require(signature == verify(stage), "Input revision changed")
    write_rows(path / "rows.ndjson", rows)
    report = dict(
        stage=stage,
        context=context,
        lock=signature,
        admission=check,
        rowsDigest=digest(rows),
        results={k: metrics.summaries(rows, k) for k in ARMS},
    )
    save(path / "summary.json", report)
    for k in ARMS:
        for sample in ("balanced", "natural"):
            stats = report["results"][k][sample]
            print(k, sample, stats["moves"], stats["criteria"], flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage", choices=("lipid", *source.PHASES))
    p.add_argument("--out", required=True, type=Path)
    args = p.parse_args()
    run(args.stage, args.out)
