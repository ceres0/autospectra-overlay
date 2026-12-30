"""Third-party study cohorts kept separate from the development and Duke runs."""

from __future__ import annotations

from collections import Counter
from pathlib import Path

from ..mrm.source import digest, require
from .corpus import Case, assign, manual, measured_center, read_channels, signal_hash
from .external import FILES, PANELS, verified_record
from .skyline import unpack_document


def files_of(doc):
    return {
        rep.get("name"): Path(rep.find("sample_file").get("file_path").replace("\\", "/")).name.casefold()
        for rep in doc.findall(".//replicate")
    }


def load(study):
    require(study in PANELS, "Unknown external source")
    results = []
    audit = {}
    used = set()
    docs = [k for k in FILES if k.startswith(study)]
    calibration_files = set()
    all_files = set()
    tables = {}
    for key in docs:
        doc, data = unpack_document(verified_record(key))
        names = files_of(doc)
        all_files.update(names.values())
        calibration = []
        if study != "korea":
            for name in names:
                if names[name] not in {names[n] for n in calibration}:
                    calibration.append(name)
                if len(calibration) == 3:
                    break
            require(len(calibration) == 3, "Insufficient calibration")
            calibration_files.update(names[n] for n in calibration)
        tables[key] = doc, data, names, calibration
    for key, (doc, data, names, calibration) in tables.items():
        tolerance = float(doc.find(".//transition_instrument").get("mz_match_tolerance"))
        batch = []
        count = 0
        reasons = Counter()
        for ch in read_channels(doc):
            center = measured_center(ch, calibration)
            for i, (rep, signals) in enumerate(data.items(), 1):
                if names[rep] in calibration_files:
                    continue
                count += 1
                issue, label = manual(ch.peaks.get(rep))
                if issue:
                    reasons[issue] += 1
                    continue
                issue, s = assign(ch, signals, tolerance, center)
                if issue:
                    reasons[issue] += 1
                    continue
                unique = (names[rep], signal_hash(s))
                if unique in used:
                    reasons["duplicateTrace"] += 1
                    continue
                used.add(unique)
                batch.append(Case(key, i, ch.number, ch.index, s, label))
        require(count == len(batch) + sum(reasons.values()), "Missing exclusions")
        results.extend(batch)
        audit[key] = dict(
            injections=len(data),
            calibration=len(calibration),
            considered=count,
            excluded=dict(reasons),
            eligible=len(batch),
            manifest=digest([[c.identity, c.signal.center, signal_hash(c.signal).hex()] for c in batch]),
        )
    return results, {
        "files": audit,
        "distinctBasenames": len(all_files),
        "calibrationBasenames": len(calibration_files),
        "testBasenames": len({identity[0] for identity in used}),
    }
