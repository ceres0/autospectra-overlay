"""Additional, independently calibrated study panels. Included files are fixed before scoring."""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter, defaultdict
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from ..mrm.baseline import ROOT
from ..mrm.source import digest, require
from .corpus import Case, assign, channel, manual, measured_center, read_channels, signal_hash
from .skyline import unpack_document
from .studies import files_of

DEFAULT = ROOT / "raw_data/peak-final-20261230"
FILES = json.loads(Path(__file__).with_name("final-sources.json").read_text())
PANELS = ("lipid", "food", "assay")


def verified(name, root=DEFAULT):
    source = FILES[name]
    path = root / source["file"]
    with path.open("rb") as f:
        require(hashlib.file_digest(f, "sha256").hexdigest() == source["sha256"], "Incorrect panel archive")
    return path


def fetch(name, root=DEFAULT):
    import httpx

    info = FILES[name]
    path = root / info["file"]
    if not path.exists():
        root.mkdir(mode=0o700, exist_ok=True, parents=True)
        with TemporaryDirectory(dir=root) as tmp:
            dest = Path(tmp) / path.name
            with (
                httpx.stream("GET", info["source"], follow_redirects=True, timeout=420) as resp,
                dest.open("xb") as f,
            ):
                resp.raise_for_status()
                for block in resp.iter_bytes():
                    require(f.tell() + len(block) < 50_000_000, "Oversize public file")
                    f.write(block)
            verified(name, Path(tmp))
            if not path.exists():
                dest.rename(path)
    return verified(name, root)


def channels(doc):
    peptides = doc.findall(".//peptide")
    if not peptides:
        return list(read_channels(doc))
    require(not doc.findall(".//molecule"), "Expected a single document type")
    result = []
    for target, peptide in enumerate(peptides, 1):
        index = 0
        for parent in peptide.findall("precursor"):
            for child in parent.findall("transition"):
                index += 1
                result.append(channel(target, index, parent, child, None))
    return result


def calibrated(channels, refs):
    # No full-document averages. Other transitions of the same target can back up
    # the nominal retention time, but only from the dedicated calibration runs.
    values = defaultdict(list)
    for c in channels:
        for name in refs:
            time = measured_center(c, [name])
            if time is not None:
                values[c.number].append(time)
    for c in channels:
        rt = measured_center(c, refs)
        if rt is None and values[c.number]:
            rt = float(np.median(values[c.number]))
        yield replace(c, expected=rt)


def document(key, seen):
    doc, by_name = unpack_document(verified(key))
    names = files_of(doc)
    require(
        len(set(names.values())) == len(names) == len(by_name) and seen.isdisjoint(names.values()),
        "Shared calibration or evaluation injection",
    )
    seen.update(names.values())
    tolerance = float(doc.find(".//transition_instrument").get("mz_match_tolerance"))
    tr = channels(doc)
    expected = list(calibrated(tr, list(names)[:3]))
    counts = Counter()
    n = 0
    examples = []
    for index, (rep, traces) in enumerate(by_name.items(), 1):
        if index <= 3:
            continue
        used = set()
        # Match once per physical transition; distinct acquisition files stay separate.
        for c in expected:
            n += 1
            reason, ref = manual(c.peaks.get(rep))
            if reason:
                counts[reason] += 1
                continue
            issue, signal = assign(c, traces, tolerance, c.expected)
            if issue:
                counts[issue] += 1
                continue
            token = signal_hash(signal)
            if token in used:
                counts["duplicateTrace"] += 1
                continue
            used.add(token)
            examples.append(Case(key, index, c.number, c.index, signal, ref))
    require(n == len(examples) + sum(counts.values()), "Missing admission status")
    audit = dict(
        considered=n,
        eligible=len(examples),
        injections=len(names),
        calibration=3,
        excluded=dict(counts),
        manifest=digest([[c.identity, c.signal.center, signal_hash(c.signal).hex()] for c in examples]),
    )
    return examples, audit


def load(panel):
    require(panel in PANELS, "Unknown last-stage cohort")
    seen = set()
    rows = []
    checks = {}
    for key in FILES:
        if key.startswith(panel):
            batch, checks[key] = document(key, seen)
            rows.extend(batch)
    return rows, checks


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--download", action="store_true")
    args = p.parse_args()
    for key in FILES:
        (fetch if args.download else verified)(key)
        print("Verified", key, flush=True)
