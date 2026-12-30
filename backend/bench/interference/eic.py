"""Read only the fixed XDR matrices in Zenodo 3756211. No R runtime or object deserializer."""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import struct
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

import numpy as np

from ..mrm.corpus import Signal
from ..mrm.metrics import ratio
from ..mrm.source import digest, require, sha
from .external import EXTERNAL, verified_record


class Numbers:
    def __init__(self, stream):
        self.stream = stream
        self.symbols = []
        require(stream.read(7) == b"RDX3\nX\n" and self.number() == 3, "Expected R XDR v3")
        stream.read(8)
        require(self.text() == "UTF-8", "Unexpected R encoding")

    def number(self):
        return struct.unpack(">I", self.stream.read(4))[0]

    def expect(self, number):
        got = self.number()
        require(got == number, f"Wrong matrix schema, expected {number}, received {got}")

    def text(self):
        n = self.number()
        require(n < 1024, "Unexpected XDR string length")
        return self.stream.read(n).decode("utf-8")

    def names(self):
        require(self.number() in (16, 131088), "Expected XDR string vector")
        count = self.number()
        require(count <= 5000, "Large name list")
        result = []
        for _ in range(count):
            require(self.number() & 255 == 9, "Expected string")
            result.append(self.text())
        return result

    def tag(self):
        self.expect(1026)
        key = self.number()
        if key == 1:
            require(self.number() & 255 == 9, "Expected XDR symbol")
            self.symbols.append(self.text())
            return self.symbols[-1]
        require(key & 255 == 255 and 0 < key >> 8 <= len(self.symbols), "Bad symbol reference")
        return self.symbols[(key >> 8) - 1]

    def labels(self, count):
        require(self.tag() == "names", "Missing labels")
        keys = self.names()
        require(
            len(keys) == count and (count == 5000 or len(set(keys)) == count),
            "Missing or duplicate sample labels",
        )
        self.expect(254)
        return keys

    def matrix(self, size, decode):
        self.expect(526)
        n = self.number()
        require(n % 2 == 0 and n <= 4096, "Invalid EIC length")
        raw = self.stream.read(n * 8)
        require(self.tag() == "dim", "Missing dimensions")
        for code in (13, 2, 2, n // 2):
            self.expect(code)
        require(self.tag() == "dimnames", "Missing dimension names")
        self.expect(19)
        self.expect(2)
        require(self.names() == [f"intensities_{size}", f"retention_t_{size}"], "Unexpected signal columns")
        self.expect(254)
        self.expect(254)
        if decode:
            return np.frombuffer(raw, dtype=">f8").reshape((-1, 2))
        return None


def read_traces(path: Path, decode=True):
    # Two windows represent one annotation. Skip shorter ±7 s traces.
    with gzip.open(path, "rb") as stream:
        r = Numbers(stream)
        reference = None
        ids0 = None
        for half in (7, 14):
            require(r.tag() == f"EIC_list_{half}", "Missing EIC list")
            r.expect(531)
            r.expect(51)
            for sample in range(51):
                r.expect(531)
                r.expect(5000)
                arrays = [r.matrix(half, decode and half == 14) for _ in range(5000)]
                ids = r.labels(5000)
                if ids0 is None:
                    ids0 = ids
                require(ids0 == ids, "Feature order changed")
                if half == 14:
                    yield sample, ids, arrays
            names = r.labels(51)
            if reference is not None:
                require(reference == names, "Inconsistent sample order")
            reference = names
            yield half, names, None
        r.expect(254)
        require(not stream.read(1), "Trailing R records")


def read_labels(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        header, *rows = csv.reader(f)
    require(len(header) == 52 and len(rows) == 5000, "Incomplete classification table")
    require(len(set(header)) == len(header), "Duplicate column")
    require(all(len(row) == 52 and set(row[1:]) <= {"", "0", "1"} for row in rows), "Unknown/missing grade")
    labels = {r[0]: r[1:] for r in rows}
    require(len(labels) == 5000, "Duplicate feature")
    return header[1:], labels


def feature_keys(path):
    """The human workbook has ten 500-row sheets with author keys in column E."""
    with ZipFile(path) as z:
        labels = ["".join(x.itertext()) for x in ET.fromstring(z.read("xl/sharedStrings.xml"))]
        ids = []
        for i in range(1, 11):
            rows = ET.fromstring(z.read(f"xl/worksheets/sheet{i}.xml")).findall(".//{*}row")
            require(len(rows) == 500, "Incomplete original sheet")
            for j, row in enumerate(rows, 1):
                node = row.find(f'{{*}}c[@r="E{j}"]')
                require(node is not None and node.get("t") == "s", "Missing feature key")
                ids.append(labels[int(node.findtext("{*}v"))].replace("_", "@"))
    return ids


def crosscheck(item_ids, items, targets):
    with targets.open(encoding="utf-8-sig", newline="") as f:
        raw = csv.reader(f)
        require(next(raw)[:3] == ["row ID", "row m/z", "row retention time"], "Missing feature columns")
        meta = {row[0]: (float(row[1]), float(row[2]) * 60) for row in raw}
    known = []
    for key, display in zip(item_ids, items, strict=True):
        known.append(key in meta)
        if key in meta:
            m, t = map(float, display.split("@"))
            u, v = meta[key]
            require(abs(u - m) <= 0.00005001 and abs(t - v) <= 0.500001, "Incorrect feature order")
    require(sum(known) == 4992, "Metadata coverage changed")
    return known


def metadata(root=EXTERNAL):
    names, before = read_labels(verified_record("unclean", root))
    names2, after = read_labels(verified_record("clean", root))
    require(names == names2 and list(before) == list(after), "Label tables do not line up")
    features = feature_keys(verified_record("ordering", root))
    verified = crosscheck(before, features, verified_record("targetTable", root))
    return names, features, verified, list(before.values()), list(after.values())


def expert(cell):
    # Article section 3.5.1: an *existing blank cell* means a definite peak.
    return {"": True, "1": False, "0": None}[cell]


def presence(rows, key="expert", central=False, only_linked=False):
    names = ("standard", "first", "combined")
    counts = {arm: Counter() for arm in names}
    changed = Counter()
    for r in rows:
        if not (r["valid"] and (not only_linked or r["linked"])):
            continue
        answer = r[key]
        if answer is None:
            continue
        ok = []
        for name in names:
            rt = r[name]
            detected = rt is not None and (not central or abs(rt - r["center"]) * 60 <= 7 + 1e-10)
            category = ("tp" if detected else "fn") if answer else ("fp" if detected else "tn")
            counts[name][category] += 1
            ok.append(answer == detected)
        if ok[0] != ok[-1]:
            changed["gained" if ok[-1] else "lost"] += 1
    scores = {}
    for name, n in counts.items():
        tp, tn, fp, fn = map(n.__getitem__, ("tp", "tn", "fp", "fn"))
        pos = tp + fn
        neg = tn + fp
        scores[name] = dict(
            n=pos + neg,
            positive=pos,
            negative=neg,
            tp=tp,
            tn=tn,
            fp=fp,
            fn=fn,
            accuracy=ratio(tp + tn, pos + neg),
            precision=ratio(tp, tp + fp),
            recall=ratio(tp, pos),
            f1=ratio(2 * tp, 2 * tp + fp + fn),
            specificity=ratio(tn, neg),
            fpr=ratio(fp, neg),
            balanced=(tp / pos + tn / neg) / 2 if pos and neg else None,
        )
    return {"scores": scores, "gained": changed["gained"], "lost": changed["lost"]}


def signal(matrix):
    if len(matrix) < 5 or not np.isfinite(matrix).all() or not (np.diff(matrix[:, 1]) > 0).all():
        return None
    times = matrix[:, 1].astype(float) / 60
    return Signal(times, matrix[:, 0].astype(float), float((times[0] + times[-1]) / 2))


def archive_rows(out):
    with gzip.open(out / "classification.ndjson.gz", "rt") as f:
        for line in f:
            yield json.loads(line)


def run(out, lock, root=EXTERNAL):
    from .compare import forecast, hashes, verify

    verify(lock, "eic")
    require(not out.exists(), "Output directory must be new")
    names, features, linked, before, after = metadata(root)
    out.mkdir(mode=0o700, parents=True)
    summary = {"files": hashes(), "lock": sha(lock.read_bytes()), "samples": []}
    records = 0
    valid = 0
    uncertain = 0
    actions = Counter()
    with gzip.open(out / "classification.ndjson.gz", "xt", compresslevel=3) as f:
        for sample, ids, traces in read_traces(verified_record("signal", root)):
            if traces is None:
                require(names == ids, "Unexpected name order")
                continue
            require(features == ids, "EIC identifiers do not match the original workbook")
            signals = [signal(m) for m in traces]
            clean = [s for s in signals if s is not None]
            outputs = iter(forecast(clean, classification=True))
            block = []
            for i, s in enumerate(signals):
                base, a, b, act, score = next(outputs) if s else (None, None, None, "invalid", None)
                r = dict(
                    sample=sample + 1,
                    row=i + 1,
                    valid=s is not None,
                    linked=linked[i],
                    center=s.center if s else None,
                    expert=expert(before[i][sample]),
                    processed=expert(after[i][sample]),
                    standard=base,
                    first=a,
                    combined=b,
                    action=act,
                    score=score,
                )
                block.append(r)
                records += 1
                valid += int(r["valid"])
                actions[act] += 1
                uncertain += int(r["expert"] is None and r["valid"])
                print(json.dumps(r, separators=(",", ":"), allow_nan=False), file=f)
            require(next(outputs, None) is None, "Extra prediction")
            summary["samples"].append({"sample": sample + 1, "digest": digest(block), **presence(block)})
            print("Sample", sample + 1, "/ 51", flush=True)
    require(records == 255_000, "Incomplete EIC cohort")
    summary.update(
        records=records,
        invalid=records - valid,
        uncertain=uncertain,
        identifierMatched=sum(linked),
        actions=dict(actions),
        primary=presence(archive_rows(out)),
        noUnlinked=presence(archive_rows(out), only_linked=True),
        cleaned=presence(archive_rows(out), key="processed"),
        center7s=presence(archive_rows(out), central=True),
    )
    require(summary["primary"]["scores"]["combined"]["n"] + uncertain == valid, "Missing outcomes")
    (out / "summary.json").write_text(json.dumps(summary, indent=2, allow_nan=False) + "\n")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--lock", type=Path, required=True)
    args = parser.parse_args()
    print(run(args.out, args.lock)["primary"])
