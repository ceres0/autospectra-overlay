"""Pre-score admission, calibration and within-channel sampling. Never inspect model outputs."""

from __future__ import annotations

import hashlib
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict

import numpy as np

from ..interference import corpus, last
from ..interference.studies import files_of
from ..mrm.source import digest, require
from . import source
from .cache import unpack_document
from .mixed import channels as read_transitions


def calibration(names):
    require(len(names) > 5, "Missing independent calibration or test run")
    return [names[round(k * (len(names) - 1) / 4)] for k in range(5)]


def locate(c, series, masses, tolerance):
    if not c.expected or c.expected <= 0:
        return "noIndependentTime", None
    a = bisect_left(masses, c.parent - tolerance - 1e-8)
    b = bisect_right(masses, c.parent + tolerance + 1e-8)
    matches = [
        q
        for q in series[a:b]
        if q.negative == c.negative
        and abs(q.precursor - c.parent) <= tolerance
        and abs(q.product - c.product) <= tolerance
    ]
    if not matches:
        return "missingMass", None
    covered = [q for q in matches if len(q.x) >= 5 and q.x[0] <= c.expected <= q.x[-1]]
    if not covered:
        return "outsideAcquisition", None
    distance = [abs(q.precursor - c.parent) + abs(q.product - c.product) for q in covered]
    best = min(distance)
    closest = [q for q, err in zip(covered, distance, strict=True) if err <= best + 1e-6]
    if len(closest) != 1:
        return "ambiguousMass", None
    return None, closest[0]


def document(key, root=source.DEFAULT):
    doc, runs = unpack_document(source.verified(key, root))
    names = files_of(doc)
    require(
        len(set(names.values())) == len(names) == len(runs) and list(names) == list(runs),
        "Incomplete or duplicate run",
    )
    refs = calibration(list(names))
    tol = float(doc.find(".//transition_instrument").get("mz_match_tolerance"))
    channels = list(last.calibrated(read_transitions(doc), refs))
    skipped = Counter()
    cases = []
    for index, (name, traces) in enumerate(runs.items(), 1):
        if name in refs:
            continue
        ordered = sorted(traces, key=lambda q: q.precursor)
        masses = [q.precursor for q in ordered]
        pending = defaultdict(list)
        for c in channels:
            reason, label = corpus.manual(c.peaks.get(name))
            if reason:
                skipped[reason] += 1
                continue
            issue, trace = locate(c, ordered, masses, tol)
            if issue:
                skipped[issue] += 1
                continue
            pending[(trace.group, trace.index)].append((c, trace, label))
        for matches in pending.values():
            if len(matches) > 1:
                skipped["aliasedTrack"] += len(matches)
                continue
            ((c, trace, label),) = matches
            issue, sig = corpus.assign(c, [trace], tol, c.expected)
            if issue:
                skipped[issue] += 1
                continue
            cases.append(corpus.Case(key, index, c.number, c.index, sig, label))
    total = len(channels) * (len(runs) - len(refs))
    require(total == sum(skipped.values()) + len(cases), "Admission accounting mismatch")
    return cases, dict(
        injections=len(names),
        calibration=[list(names).index(n) + 1 for n in refs],
        channels=len(channels),
        considered=total,
        excluded=dict(skipped),
        eligible=len(cases),
        manifest=digest([[c.identity, c.signal.center, corpus.signal_hash(c.signal).hex()] for c in cases]),
    )


def strata(cases):
    """Selection is independent of signal strength. Area is used for evaluation-only tags."""
    grouped = defaultdict(list)
    for c in cases:
        grouped[(c.group, c.target, c.transition)].append(c)
    tagged = {}
    for group in grouped.values():
        pos = [c for c in group if c.label.positive]
        neg = [c for c in group if not c.label.positive]
        size = min(len(pos), len(neg))

        def rank(c):
            return hashlib.sha256(("weak-20261230|" + c.identity).encode()).digest()

        balanced = {c.identity for pool in (pos, neg) for c in sorted(pool, key=rank)[:size]}
        q = float(np.quantile([c.label.area for c in pos], 0.25)) if pos else None
        for c in group:
            weak = c.label.positive and c.label.area <= q
            tagged[c.identity] = dict(
                balanced=c.identity in balanced,
                weak=weak,
                stableWeak=weak and len(pos) >= 4,
                flat=bool(np.ptp(c.signal.y) == 0),
            )
    require(len(tagged) == len(cases), "Repeated sample key")
    return tagged


def load(stage, root=source.DEFAULT):
    if stage == "lipid":
        cases, audit = last.load(stage)
    else:
        cases = []
        audit = {}
        for key in source.keys(stage):
            group, audit[key] = document(key, root)
            cases.extend(group)
    return cases, audit, strata(cases)
