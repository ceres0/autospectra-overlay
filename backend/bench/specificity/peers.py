"""Extra observations for F only. No selection based on peer annotation or answer availability."""

from __future__ import annotations

from collections import defaultdict

from ..interference import corpus, last
from ..mrm.source import digest, require
from . import cohort, source
from .cache import unpack_document
from .mixed import channels as read_transitions


def grouped(cases):
    groups = defaultdict(list)
    for i, c in enumerate(cases):
        groups[c.group].append((i, c))
    for key, queries in groups.items():
        path = last.verified(key) if key in last.FILES else source.verified(key)
        doc, runs = unpack_document(path)
        refs = list(runs)[:3] if key in last.FILES else cohort.calibration(list(runs))
        channels = list(last.calibrated(read_transitions(doc), refs))
        tol = float(doc.find(".//transition_instrument").get("mz_match_tolerance"))
        by_run = defaultdict(list)
        for i, c in queries:
            by_run[c.sample].append((i, c))
        for sample, items in by_run.items():
            name = list(runs)[sample - 1]
            require(name not in refs, "Calibration run in context")
            traces = sorted(runs[name], key=lambda t: t.precursor)
            masses = [t.precursor for t in traces]
            targets = {c.target for _, c in items}
            indexed = defaultdict(dict)
            for ch in channels:
                if ch.number not in targets:
                    continue
                issue, t = cohort.locate(ch, traces, masses, tol)
                if issue:
                    continue
                issue, s = corpus.assign(ch, [t], tol, ch.expected)
                if issue:
                    continue
                token = corpus.signal_hash(s)
                indexed[ch.number].setdefault(token, s)
            observations = {}
            links = {}
            for i, c in items:
                key0 = corpus.signal_hash(c.signal)
                entries = indexed[c.target]
                require(key0 in entries, "Failed independent peer join")
                peers = []
                for token, sig in entries.items():
                    if token == key0 or abs(sig.center - c.signal.center) > 0.05:
                        continue
                    if sig.y.max() == sig.y.min():
                        continue
                    slot = (token, sig.center)
                    if slot not in observations:
                        observations[slot] = len(observations)
                    peers.append(observations[slot])
                links[i] = peers
            ordered = {
                (corpus.signal_hash(sig), sig.center): sig
                for group in indexed.values()
                for sig in group.values()
            }
            signals = [ordered[slot] for slot in observations]
            yield links, signals, digest([[slot[0].hex(), slot[1]] for slot in observations])
