"""Independent, explicitly MI-flagged integrations from MRMhub Dataset 4.

Only reads the authors' feature lists, mzML and independent MassHunter table.
Never run an executable from the archive. Never infer a true negative from a blank.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import numpy as np

from . import baseline, evaluate
from .corpus import Signal, value
from .metrics import quantile, ratio
from .source import chromatograms, digest, require, sha

ROOT = baseline.ROOT / "raw_data/mrmhub-21619042"
ARCHIVE = "MRMhub-Dataset4.zip"
TABLE = "Dataset4_IntegrationResults_MassHunter.csv"
COMMIT = "dea5bf95dacaeb85a4dfaf6bdf7cb7876de6650d"
INPUTS = {
    ARCHIVE: (
        "https://zenodo.org/api/records/21619042/files/MRMhub-Dataset4.zip/content",
        "e68927287ed91153c41b3c8097ded1f7a08c61ea88fa71165d3ca8aeb9e19b55",
    ),
    TABLE: (
        f"https://raw.githubusercontent.com/SLINGhub/MRMhub-workflows/{COMMIT}/data/dataset-4/{TABLE}",
        "4bbe03e9f4dadc1d9ac7edb1bb571f13080f4d1c231eb1656c61b63bfcbb3910",
    ),
}


def check(path, expected):
    with path.open("rb") as f:
        require(hashlib.file_digest(f, "sha256").hexdigest() == expected, "Incorrect MRMhub input")


def fetch(root):
    import httpx

    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    for name, (url, fingerprint) in INPUTS.items():
        target = root / name
        if not target.exists():
            with TemporaryDirectory(dir=root) as tmp:
                partial = Path(tmp) / name
                with (
                    httpx.stream("GET", url, follow_redirects=True, timeout=240) as reply,
                    partial.open("xb") as f,
                ):
                    reply.raise_for_status()
                    for block in reply.iter_bytes():
                        require(f.tell() + len(block) < 115_000_000, "Oversize input")
                        f.write(block)
                check(partial, fingerprint)
                if not target.exists():
                    partial.rename(target)
        check(target, fingerprint)


@dataclass(frozen=True)
class Entry:
    injection: int
    target: int
    panel: str
    kind: str
    signal: Signal
    trace: int
    override: bool
    rt: float
    area: float
    manual: bool


def channels_for_feature(feature, channels):
    center = float(feature["RT (w.r.t. reference sample)"])
    masses = tuple(round(float(feature[k]), 1) for k in ("Precursor_Ion", "Product_Ion"))
    index = next(v for k, v in feature.items() if k.startswith("chromatogram_index "))
    matches = [
        (i, x, y)
        for transition, pieces in channels.items()
        if transition[1:] == masses
        for i, x, y in pieces
        if len(x) >= 5 and x[0] <= center <= x[-1]
    ]
    if index:
        matches = [part for part in matches if part[0] == int(index)]
    if len(matches) != 1:
        return None
    i, x, y = matches[0]
    if not (np.isfinite(x).all() and np.isfinite(y).all() and (np.diff(x) > 0).all()):
        return None
    return i, Signal(x, y, center), bool(index)


def features(archive, group):
    prefix = f"Dataset4/MRMhub-INTEGRATOR/{group}/"
    rows = list(csv.DictReader(io.StringIO(archive.read(prefix + "feature_list.csv").decode("utf-8-sig"))))
    mapping = {r["Feature_ID"].casefold(): r for r in rows}
    paths = {
        Path(p).stem.casefold(): p
        for p in archive.namelist()
        if p.startswith(prefix + "mzML/") and p.endswith(".mzML")
    }
    require(len(paths) == 33 and len(mapping) == len(rows) == 64, "Unexpected method list")
    return paths, mapping


def reference_row(header, fields, row, index):
    offset = 7 + 6 * index
    label = header[offset].removesuffix(" Results")
    internal = label.endswith(" (ISTD)")
    panel = "standard" if internal else "analyte"
    name = label.removesuffix(" (ISTD)").casefold()
    keys = fields[offset : offset + 6]
    require(keys[:2] == ["RT", "Area"] and "MI" in keys, "Invalid MassHunter header")
    flag = row[offset + keys.index("MI")]
    require(flag in ("True", "False"), "Unknown integration flag")
    return name, panel, flag == "True", value(row[offset]), value(row[offset + 1])


def load(root=ROOT):
    for name, (_, fingerprint) in INPUTS.items():
        check(root / name, fingerprint)
    with (root / TABLE).open(encoding="utf-8-sig", newline="") as f:
        header, fields, *entries = csv.reader(f)
    require(len(entries) == len({r[3] for r in entries}) == 30, "Nonunique MassHunter injections")
    require(all(len(r) == 187 for r in [header, fields, *entries]), "Partial integration export")
    audit = {k: Counter() for k in ("analyte", "standard")}
    result = []
    with ZipFile(root / ARCHIVE) as z:
        metadata = {name: features(z, name) for name in ("SST", "ASSAY")}
        for j, row in enumerate(entries, 1):
            paths, mapping = metadata["SST" if row[4] == "ResponseCheck" else "ASSAY"]
            path = paths[Path(row[3]).stem.casefold()]
            channels = chromatograms(z.read(path))
            used = set()
            for k in range(30):
                name, panel, manual, rt, area = reference_row(header, fields, row, k)
                s = audit[panel]
                s["total"] += 1
                s["markedManual"] += int(manual)
                # No reference times enter this join. The author-supplied override
                # distinguishes repeated mass pairs, and differs across subsets.
                pair = channels_for_feature(mapping[name], channels)
                if pair is None:
                    s["ambiguousOrMissing"] += 1
                    continue
                trace, signal, override = pair
                require(trace not in used, "Reused signal in MRMhub")
                used.add(trace)
                if rt is None or area is None or area <= 0 or rt <= 0:
                    s["invalidOrAbsent"] += 1
                    continue
                s["eligible"] += 1
                s["override"] += int(override)
                s["manualEligible"] += int(manual)
                result.append(Entry(j, k + 1, panel, row[4], signal, trace, override, rt, area, manual))
    return result, {k: dict(v) for k, v in audit.items()}


def prediction(ref, option):
    if not option:
        return {"outcome": "miss", "rt": None, "area": None, "err": None}
    t, area, start, end = option
    hit = abs(t - ref.rt) <= 0.1 + 1e-12
    return {
        "rt": t,
        "area": area,
        "start": start,
        "end": end,
        "outcome": "hit" if hit else "wrong",
        "err": abs(area / ref.area - 1) * 100 if hit else None,
        "signedPct": (area / ref.area - 1) * 100 if hit else None,
    }


def grade(entry, raw, details):
    def peak(decision):
        p = decision["peak"]
        if not p:
            return None
        a = p["integral"]
        return p["rt"], a["area"], a["start"], a["end"]

    initial = baseline.pick(raw, entry.signal)
    rule, first, last = details
    choices = {
        "current": (initial[0], initial[1], initial[3], initial[4]) if initial else None,
        "screen": peak(rule),
        "trained": peak(first),
        "refined": peak(last),
    }
    choices["advised"] = choices["refined"] if last.get("quality", {}).get("recommend") else None
    queued = choices["advised"] is None and choices["screen"] is not None
    hypothesis = choices["advised"]
    if queued:
        original = choices["refined"]
        hypothesis = original if original and original[0] == choices["screen"][0] else choices["screen"]
    choices["ifAccepted"] = hypothesis
    return {
        "id": f"Hub-{entry.injection:02d}-{entry.target:03d}",
        "method": entry.panel,
        "kind": entry.kind,
        "injection": entry.injection,
        "target": entry.target,
        "channel": entry.trace,
        "center": entry.signal.center,
        "override": entry.override,
        "reference": {"manual": entry.manual, "rt": entry.rt, "area": entry.area},
        "predictions": {key: prediction(entry, p) for key, p in choices.items()},
        "modelWarnings": last.get("warnings", []),
        "queued": queued,
    }


def summarize(subset):
    scores = {}
    for name in ("current", "screen", "trained", "refined", "advised", "ifAccepted"):
        items = [r["predictions"][name] for r in subset]
        errors = [p["err"] for p in items if p["outcome"] == "hit"]
        counts = Counter(p["outcome"] for p in items)
        row = {
            "total": len(items),
            "tp": len(errors),
            "wrong": counts["wrong"],
            "miss": counts["miss"],
            "localization": ratio(len(errors), len(items)),
            "medianAPE": quantile(errors, 0.5),
            "p90APE": quantile(errors, 0.9),
        }
        for tol in (5, 10, 20):
            ok = sum(e <= tol + 1e-10 for e in errors)
            row[f"within{tol}"] = ok
            row[f"agreement{tol}"] = ratio(ok, len(errors))
            row[f"joint{tol}"] = ratio(ok, len(items))
        scores[name] = row
    return scores


def panel(rows):
    manual = [r for r in rows if r["reference"]["manual"]]
    common = [
        r for r in manual if all(r["predictions"][k]["outcome"] == "hit" for k in ("current", "refined"))
    ]
    return {
        "injections": len({r["injection"] for r in rows}),
        "analytes": len({r["target"] for r in rows}),
        "manual": summarize(manual),
        "manualCommon": summarize(common),
        "manualNoOverride": summarize([r for r in manual if not r["override"]]),
        "manualNonblank": summarize([r for r in manual if "blank" not in r["kind"].lower()]),
        "manualByType": {
            kind: summarize([r for r in manual if r["kind"] == kind])
            for kind in sorted({r["kind"] for r in manual})
        },
        "other": summarize([r for r in rows if not r["reference"]["manual"]]),
        "all": summarize(rows),
        "queued": sum(r["queued"] for r in rows),
        "manualQueued": sum(r["queued"] for r in manual),
    }


def run(out, root=ROOT):
    require(not out.exists(), "Use a new directory")
    entries, audit = load(root)
    signals = [c.signal for c in entries]
    models = [evaluate.FIRST, evaluate.MODEL]
    results = evaluate.forecast(signals, [json.loads(p.read_text()) for p in models])
    rows = [grade(*args) for args in zip(entries, baseline.full(signals), results, strict=True)]
    report = {
        "meta": {
            "coverage": audit,
            "unpairedRaw": 3,
            "inputDigests": {key: fp for key, (_, fp) in INPUTS.items()},
            "modelDigests": [sha(p.read_bytes()) for p in models],
            "adapterDigest": sha(Path(__file__).read_bytes()),
            "rowDigest": digest(rows),
        },
        "summary": {key: panel([r for r in rows if r["method"] == key]) for key in audit},
    }
    out.mkdir(mode=0o700, parents=True)
    (out / "summary.json").write_text(json.dumps(report, indent=2, allow_nan=False))
    with (out / "cases.ndjson").open("x") as f:
        for row in rows:
            print(json.dumps(row, allow_nan=False), file=f)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.download:
        fetch(args.root)
    if args.out is None:
        print(load(args.root)[1])
    else:
        summary = run(args.out, args.root)
        for name, r in summary["summary"]["analyte"]["manual"].items():
            print(name, r["total"], r["tp"], r["within5"], r["agreement5"])
