"""Join expert targets to unique raw quantifier traces using method metadata only."""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from zipfile import ZipFile

import numpy as np

from .source import (
    DEFAULT,
    LABEL_FILES,
    SOURCES,
    check_inputs,
    chromatograms,
    digest,
    members,
    require,
    sheet,
    sources,
    transition,
)


def key(s):
    return "".join(s.split()).casefold()


def value(s):
    try:
        v = float(s)
    except (ValueError, TypeError):
        return None
    return v if math.isfinite(v) else None


def specimen(name):
    """Same extract condition, independent of filename conventions or acquisition order."""
    stem = Path(name).stem
    m = re.fullmatch(
        r"\d{8}(H2O|serum|HEK(?:293)?|HepG2)_(MeOH[_-]ACN|MeOH|ACN)(?:_(0|0-01|0-1|1)ppmAcCoA)?", stem, re.I
    )
    require(m is not None, "Unknown specimen design")
    matrix, solvent, level = m.groups()
    matrix = matrix.lower().replace("293", "")
    return (matrix, solvent.lower().replace("-", "_"), level or "0")


SPLITS = {
    "fit": (("HILIC1b", "HILIC2"), ("h2o", "hek")),
    "validation": (("HILIC1b", "HILIC2"), ("serum",)),
    "test": (("HILIC1b", "HILIC2"), ("hepg2",)),
    "external": (("RP",), ("hepg2",)),
    "supplement": (("RP",), ("h2o", "hek", "serum")),
}


def assignments(root=DEFAULT):
    result = defaultdict(list)
    unique = set()
    for method in SOURCES:
        with ZipFile(root / (method + ".zip")) as z:
            names = sorted(set(members(z)) - LABEL_FILES)
        for n, name in enumerate(names):
            group = specimen(name)
            require((method, group) not in unique, "Duplicated sample")
            unique.add((method, group))
            choices = [
                part
                for part, (methods, groups) in SPLITS.items()
                if method in methods and group[0] in groups
            ]
            require(len(choices) == 1, "Every injection has one role")
            result[choices[0]].append((method, n + 1, name, group))
    development = {g for p in ("fit", "validation") for *_, g in result[p]}
    require(
        not development.intersection(g for p in ("test", "external") for *_, g in result[p]),
        "Leaking specimen",
    )
    require(len({g for *_, g in result["fit"]}) == 24 and len(unique) == 144, "Incomplete assignment")
    return dict(result)


def manifest(root=DEFAULT):
    groups = assignments(root)
    return {
        k: {"injections": len(v), "specimens": len({g for *_, g in v}), "sha256": digest(v)}
        for k, v in groups.items()
    }


@dataclass(frozen=True)
class Signal:
    x: np.ndarray = field(repr=False)
    y: np.ndarray = field(repr=False)
    center: float


@dataclass(frozen=True)
class Reference:
    rt: float
    left: float
    right: float
    area: float
    height: float
    report: int | None
    concordant: bool
    review_left: float | None = None
    review_right: float | None = None

    @property
    def has_review_interval(self):
        return (
            self.review_left is not None
            and self.review_right is not None
            and 0 <= self.review_left < self.review_right
        )

    def reviewed_at(self, rt):
        return self.report == 2 and self.has_review_interval and self.review_left <= rt <= self.review_right

    @property
    def positive(self):
        return self.area > 0


@dataclass(frozen=True)
class Example:
    method: str
    injection: int
    group: tuple
    target: int
    trace: int
    signal: Signal
    truth: Reference
    remapped: bool

    @property
    def identity(self):
        return f"{self.method}-{self.injection:02d}-{self.target:03d}"


def targets(db, ref, manual):
    lookup = defaultdict(list)
    all_channels = defaultdict(set)
    for row in db[1:]:
        if row.get(4) == "12C" and row.get(9) == "1":
            name = key(row[1])
            all_channels[name].add(transition(row[10] == "Positive", row[11], row[12]))
            if row.get(8) == "1":
                lookup[name].append(row)
    columns = [c - 2 for c, text in ref[1].items() if text == "RT"]
    require(
        all(
            [ref[1].get(c + i) for i in range(5)] == ["Area", "Height", "RT", "Int. Start", "Int. End"]
            and c in ref[0]
            for c in columns
        ),
        "Unexpected expert workbook",
    )
    require(len(set(key(ref[0][c]) for c in columns)) == len(columns), "Duplicated expert targets")
    scores = defaultdict(list)
    for c, text in manual[1].items():
        if text == "Score":
            scores[key(manual[0][c])].append(c)
    for ordinal, c in enumerate(columns, 1):
        name = key(ref[0][c])
        matches = lookup.get(name, [])
        mc = scores[name][0] if len(scores[name]) == 1 else None
        if len(matches) != 1:
            yield "noUniqueQuantifier", None
            continue
        row = matches[0]
        expected = value(row.get(7))
        if not expected or expected <= 0:
            yield "noMethodRT", None
            continue
        require(row[10] in {"Positive", "Negative"}, "Missing ion polarity")
        mass = transition(row[10] == "Positive", row[11], row[12])
        # A channel explicitly labelled "Qualifier" by the reference lab
        # cannot be the source of its primary integration. No outcome is read.
        next_col = columns[ordinal] if ordinal < len(columns) else max(ref[0]) + 1
        excluded = set()
        for j, description in ref[0].items():
            if not c < j < next_col:
                continue
            pair = re.fullmatch(
                r"Qualifier\s*\((\d+(?:\.\d+)?)\s*->\s*(\d+(?:\.\d+)?)\)",
                description.replace(",", "."),
                re.I,
            )
            require(pair is not None, "Unknown qualifier heading")
            excluded.add((round(float(pair[1]), 1), round(float(pair[2]), 1)))
        options = [k for k in all_channels[name] if k[1:] not in excluded and k[0] == mass[0]]
        if len(options) != 1:
            yield "ambiguousPrimary", None
            continue
        yield None, (ordinal, c, mc, options[0], expected, options[0] != mass)


def book_by_sample(tab, first):
    data = {}
    for row in tab[2:]:
        if first not in row:
            continue
        name = Path(row[first]).stem.casefold()
        require(name not in data, "Duplicated injection reference")
        data[name] = row
    return data


def reference(label, c, manual, mc):
    area, height, rt, lo, hi = [value(label.get(c + k)) for k in range(5)]
    if area is None or area < 0:
        return None
    if area > 0 and (None in (lo, rt, hi) or not 0 <= lo < rt < hi):
        return None
    mark = value(manual.get(mc)) if mc else None
    report = int(mark) if mark in (0.0, 1.0, 2.0) else None
    lower, upper = (value(manual.get(mc + k)) for k in (1, 2)) if mc else (None, None)
    confirmed = (
        report == 2
        and area > 0
        and lower is not None
        and upper is not None
        and lower <= rt <= upper
        or report == 0
        and area == 0
    )
    return Reference(
        rt if area else 0,
        lo if area else 0,
        hi if area else 0,
        area,
        height or 0,
        report,
        confirmed,
        lower,
        upper,
    )


def pair_injection(channels, mapping, reference_row, quality_row, stats):
    # Resolve the scheduled segment before consulting any peak or review labels.
    eligible = []
    for problem, record in mapping:
        stats["allTargets"] += 1
        if problem:
            stats[problem] += 1
            continue
        ordinal, c, mc, mass, center, remapped = record
        candidates = channels.get(mass, [])
        if not candidates:
            stats["missingTransition"] += 1
            continue
        matches = [(tid, x, y) for tid, x, y in candidates if len(x) >= 3 and x[0] <= center <= x[-1]]
        if len(matches) != 1:
            stats["ambiguousSegment" if len(matches) > 1 else "centerOutsideAcquisition"] += 1
            continue
        tid, x, y = matches[0]
        eligible.append((ordinal, c, mc, tid, x, y, center, remapped))
    repeated = Counter(r[3] for r in eligible)
    for ordinal, c, mc, tid, x, y, center, remapped in eligible:
        if repeated[tid] != 1:
            stats["sharedQuantifierTrace"] += 1
            continue
        if len(x) < 5 or not (np.isfinite(x).all() and np.isfinite(y).all() and np.all(np.diff(x) > 0)):
            stats["invalidTrace"] += 1
            continue
        truth = reference(reference_row, c, quality_row, mc)
        if truth is None:
            stats["incompleteReference"] += 1
            continue
        stats["eligible"] += 1
        yield ordinal, tid, Signal(x, y, center), truth, remapped


def load(part, root=DEFAULT):
    methods, matrices = SPLITS[part]
    check_inputs(root, methods)
    raw = assignments(root)[part]
    cases = []
    audit = {}
    for method in methods:
        counts = Counter()
        db = sheet((root / sources(method)[0][0]).read_bytes())
        with ZipFile(root / (method + ".zip")) as z:
            files = members(z)
            labels = sheet(z.read(files["trainingSolution.xlsx"]))
            reviews = sheet(z.read(files["manual_peakcheck.xlsx"]))
            source = book_by_sample(labels, 3)
            quality = book_by_sample(reviews, 1)
            all_names = {Path(f).stem.casefold() for f in files if f.endswith(".mzML")}
            extra = len(source.keys() - all_names)
            extra_reviews = len(quality.keys() - all_names)
            mapping = list(targets(db, labels, reviews))
            for name, number, path, group in raw:
                if name != method:
                    continue
                require(group[0] in matrices, "Wrong partition")
                keyname = Path(path).stem.casefold()
                require(keyname in source and keyname in quality, "Missing reference row")
                channels = chromatograms(z.read(files[path]))
                for ordinal, tid, signal, target, remapped in pair_injection(
                    channels, mapping, source[keyname], quality[keyname], counts
                ):
                    cases.append(Example(method, number, group, ordinal, tid, signal, target, remapped))
        require(counts["allTargets"] * 2 == sum(counts.values()), "Unaccounted exclusions")
        audit[method] = dict(counts, unmatchedWorkbookRows=extra, unmatchedReviewRows=extra_reviews)
    require(len(set(c.identity for c in cases)) == len(cases), "Duplicated channel target")
    return cases, audit
