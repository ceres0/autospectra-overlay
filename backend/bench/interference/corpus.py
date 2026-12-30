"""Deterministic admission before prediction, with a separate reference object."""

from __future__ import annotations

import csv
import hashlib
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ..mrm.corpus import Signal, value
from ..mrm.source import digest, require
from .skyline import DEFAULT, checked, read_document

PRIMARY = ("isotope", "biocrates")
TRANSFER = ("poly", "brain")
PARTS = {"primary": PRIMARY, "transfer": TRANSFER, "quality": ("qc",), "control": ("format",)}


@dataclass(frozen=True)
class Reference:
    positive: bool
    rt: float | None
    lo: float | None
    hi: float | None
    area: float | None
    origin: str


@dataclass(frozen=True)
class Case:
    group: str
    sample: int
    target: int
    transition: int
    signal: Signal
    label: Reference

    @property
    def identity(self):
        return f"{self.group}-{self.sample:03d}-{self.target:03d}-{self.transition:02d}"


@dataclass(frozen=True)
class Channel:
    number: int
    index: int
    parent: float
    product: float
    negative: bool
    expected: float | None
    peaks: dict


def read_channels(doc):
    for k, element in enumerate(doc.findall(".//molecule"), 1):
        idx = 0
        for parent in element.findall("precursor"):
            for child in parent.findall("transition"):
                idx += 1
                yield channel(k, idx, parent, child, value(element.get("explicit_retention_time")))


def channel(k, index, parent, tr, rt):
    records = tr.findall("transition_results/transition_peak")
    peaks = {p.get("replicate"): p for p in records if int(p.get("step", "0")) == 0}
    require(len(records) == len(peaks), "Ambiguous replicate or optimization step")
    return Channel(
        k,
        index,
        float(tr.findtext("precursor_mz")),
        float(tr.findtext("product_mz")),
        int(parent.get("charge")) < 0,
        rt,
        peaks,
    )


def manual(peak, origin="manual"):
    if peak is None:
        return "unmarked", None
    if origin == "manual" and peak.get("user_set") != "TRUE":
        return "notManual", None
    rt, lo, hi, area = [value(peak.get(k)) for k in ("retention_time", "start_time", "end_time", "area")]
    # Skyline only serializes peak fields for nonempty transitions. Require an explicit
    # user-set element without any measured fields. Missing XML elements are never negatives.
    if origin == "manual" and not any(
        k in peak.attrib for k in ("retention_time", "start_time", "end_time", "area", "height")
    ):
        return None, Reference(False, None, None, None, None, origin)
    if None in (rt, lo, hi, area) or not (area > 0 and 0 <= lo < rt < hi):
        return "incompleteReference", None
    return None, Reference(True, rt, lo, hi, area, origin)


def measured_center(channel, calibration):
    """Use only separate calibration injections. Never use the full-panel measured mean."""
    if not calibration:
        return channel.expected
    anchors = []
    for name in calibration:
        peak = channel.peaks.get(name)
        if peak is not None:
            rt = value(peak.get("retention_time"))
            if rt and rt > 0:
                anchors.append(rt)
    return float(np.median(anchors)) if anchors else None


def assign(channel, series, tolerance, center):
    if not center or center <= 0:
        return "noIndependentTime", None
    matches = [
        q
        for q in series
        if q.negative == channel.negative
        and abs(q.precursor - channel.parent) <= tolerance
        and abs(q.product - channel.product) <= tolerance
    ]
    if not matches:
        return "missingMass", None
    aligned = [q for q in matches if len(q.x) >= 5 and q.x[0] <= center <= q.x[-1]]
    if not aligned:
        return "outsideAcquisition", None
    errors = [abs(q.precursor - channel.parent) + abs(q.product - channel.product) for q in aligned]
    closest = [q for q, delta in zip(aligned, errors, strict=True) if delta <= min(errors) + 1e-6]
    if len(closest) != 1:
        return "ambiguousMass", None
    trace = closest[0]
    x, y = trace.x.astype(float), trace.y.astype(float)
    if not (np.isfinite(x).all() and np.isfinite(y).all() and (np.diff(x) > 0).all()):
        return "invalidGrid", None
    return None, Signal(x, y, center)


def physical_files(doc):
    return {
        Path(p.get("file_path").replace("\\", "/")).name.casefold() for p in doc.findall(".//sample_file")
    }


def structure(group, root=DEFAULT):
    """Metadata only. No result-field statistics are used to choose a model."""
    doc, by_name = read_document(group, root)
    tolerance = float(doc.find(".//transition_instrument").get("mz_match_tolerance"))
    return doc, by_name, tolerance


def signal_hash(s):
    return hashlib.sha256(s.x.tobytes() + s.y.tobytes()).digest()


def sources(group, doc, by_name, root):
    names = list(by_name)
    if group == "qc":
        return qc_rows(doc, by_name, root)
    calibration = names[:3] if group in TRANSFER else []

    def generate():
        for ch in read_channels(doc):
            center = measured_center(ch, calibration)
            for rep in names[len(calibration) :]:
                cause, label = manual(ch.peaks.get(rep), "control" if group == "format" else "manual")
                yield ch, rep, center, cause, label

    return calibration, generate()


def dataset(group, root=DEFAULT):
    doc, by_name, tolerance = structure(group, root)
    numbers = {rep: i for i, rep in enumerate(by_name, 1)}
    calibration, entries = sources(group, doc, by_name, root)
    result = []
    excluded = Counter()
    seen = set()
    total = 0
    for ch, rep, center, reason, label in entries:
        total += 1
        require(rep not in calibration, "Calibration/test leakage")
        if reason:
            excluded[reason] += 1
            continue
        issue, signal = assign(ch, by_name[rep], tolerance, center)
        if issue:
            excluded[issue] += 1
            continue
        # Within a run a physical trace may be listed under two labels.
        key = (rep, signal_hash(signal))
        if key in seen:
            excluded["duplicateTrace"] += 1
            continue
        seen.add(key)
        result.append(Case(group, numbers[rep], ch.number, ch.index, signal, label))
    require(total == len(result) + sum(excluded.values()), "Cohort counts do not reconcile")
    require(len({c.identity for c in result}) == len(result), "Duplicate case identifier")
    return result, dict(
        injections=len(by_name),
        calibration=len(calibration),
        considered=total,
        excluded=dict(excluded),
        eligible=len(result),
        manifest=digest([[c.identity, c.signal.center, signal_hash(c.signal).hex()] for c in result]),
    )


def load(part, root=DEFAULT):
    cases = []
    coverage = {}
    for group in PARTS[part]:
        batch, counts = dataset(group, root)
        cases.extend(batch)
        coverage[group] = counts
    return cases, coverage


def validate_partitions(root=DEFAULT):
    samples = set()
    for name in PRIMARY + TRANSFER + ("qc",):
        doc, by = read_document(name, root)
        files = physical_files(doc)
        require(
            len(files) == len(by) and samples.isdisjoint(files), "Shared acquisition between partitions"
        )
        samples.update(files)


def xml_key(sequence, charge, fragment, product):
    # The XML and Skyline text exports round modification masses differently.
    # Strip bracketed annotations only after requiring a unique sequence + product match.
    return re.sub(r"\[.*?\]", "", sequence), charge, fragment, product


def table_key(row):
    return (
        row["FileName"],
        *xml_key(
            row["PeptideModifiedSequence"], row["PrecursorCharge"], row["FragmentIon"], row["ProductCharge"]
        ),
    )


def qc_metadata(doc, by_name, root):
    with checked("traces", root).open(encoding="utf-8-sig") as f:
        traces = [r for r in csv.DictReader(f, delimiter="\t") if r["IsotopeLabelType"] == "light"]
    files = {r["FileName"] for r in traces}
    rep = {}
    for name in files:
        options = [r for r in by_name if Path(name).stem.endswith(r)]
        require(len(options) == 1, "Unmatched run alias")
        rep[name] = options[0]
    require(len(set(rep.values())) == len(files) == len(by_name), "Non-unique run names")
    lookup = defaultdict(list)
    for k, p in enumerate(doc.findall(".//peptide"), 1):
        idx = 0
        for parent in p.findall("precursor"):
            if parent.get("isotope_label", "light") != "light":
                continue
            for tr in parent.findall("transition"):
                idx += 1
                label = xml_key(
                    p.get("modified_sequence"),
                    parent.get("charge"),
                    tr.get("fragment_type") + tr.get("fragment_ordinal"),
                    tr.get("product_charge"),
                )
                lookup[label].append(channel(k, idx, parent, tr, None))
    links = {}
    for r in traces:
        key = table_key(r)
        found = lookup[key[1:]]
        require(
            len(found) == 1 and abs(found[0].product - float(r["ProductMz"])) < 0.001, "Unmatched product"
        )
        require(key not in links, "Duplicate QC channel")
        links[key] = (found[0], rep[key[0]])
    return links


def unique_intervals(raw):
    # The published paired-channel export contains each identical row twice.
    boundaries = {}
    for r in raw:
        key = (r["File Name"], r["Peptide Modified Sequence"], r["Precursor Charge"])
        require(key not in boundaries or boundaries[key] == r, "Conflicting quality interval")
        boundaries[key] = r
    return boundaries


def qc_rows(doc, by_name, root):
    links = qc_metadata(doc, by_name, root)
    calibration = list(by_name)[:1]
    with checked("bounds", root).open(encoding="utf-8-sig") as f:
        raw = list(csv.DictReader(f))
    boundaries = unique_intervals(raw)
    with checked("grades", root).open(encoding="utf-8-sig") as f:
        grades = list(csv.DictReader(f))
    require(
        len(grades) == len(links) == len(set(map(table_key, grades)) & links.keys()), "Missing quality rows"
    )

    def generate():
        for r in grades:
            ch, rep = links[table_key(r)]
            if rep in calibration:
                continue
            center = measured_center(ch, calibration)
            state = r["Status"]
            require(state in ("ok", "Flag"), "Undocumented QC state")
            if state == "Flag":
                yield ch, rep, center, None, Reference(False, None, None, None, None, "quality")
                continue
            error, ref = manual(ch.peaks.get(rep), "quality")
            b = boundaries.get((r["FileName"], r["PeptideModifiedSequence"], r["PrecursorCharge"]))
            if error or b is None:
                yield ch, rep, center, "missingSoftwareReference", None
                continue
            lo = value(b.get("Min Start Time"))
            hi = value(b.get("Max End Time"))
            if lo is None or hi is None or not lo < ref.rt < hi:
                yield ch, rep, center, "invalidQualityWindow", None
                continue
            yield ch, rep, center, None, Reference(True, ref.rt, lo, hi, ref.area, "quality")

    return calibration, generate()
