"""Read a pinned, publicly available subset of the automRm demonstration repository.

Archives are never extracted. Only data members whose content digest is pinned
below are used; no source code, R objects, formulas, or deserializers are run.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import xml.etree.ElementTree as ET
import zlib
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import numpy as np

PIN = "c57f03d248097a70a5795195c7380d256a920381"
BASE = "https://gitlab.gwdg.de/api/v4/projects/joerg.buescher%2Fdemodata/repository/"
SOURCES = {
    "HILIC1b": [
        "HILIC1",
        "2ef68ef693bb20c974f6c7394dff2371778a781259344f585bc8f33e437e9d4a",
        "94389ed2a604827bed573e854f78d2a5fd3fd9d2f328a62bbb6ac50b388a1f2f",
    ],
    "HILIC2": [
        "HILIC2",
        "086245a86e17025917a68bef95b8df804eca1df5946531330344a67194a5fed7",
        "3084571f8c4d87de87efc1dba8a4790c09ba12911a5d786023a145025c3570d2",
    ],
    "RP": [
        "RP",
        "7405b1634b7c6128ed57dfa2d6daa6903852809a3dddfa47be4622be93539275",
        "056a9ab05f82c4baf2615dea68f06a3573d65a1ae84e3d825df8051b44ce0df9",
    ],
}
DEFAULT = Path(__file__).resolve().parents[3] / "raw_data" / ("automrm-" + PIN[:10])
LABEL_FILES = {"trainingSolution.xlsx", "manual_peakcheck.xlsx"}


def require(v, message):
    if not v:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest(obj):
    return sha(json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode())


def sources(method):
    table, db_hash, files_hash = SOURCES[method]
    name = f"metabdb_{table}.xlsx"
    return [
        (name, f"{BASE}files/{name}/raw?ref={PIN}", db_hash),
        (method + ".zip", f"{BASE}archive.zip?sha={PIN}&path={method}", files_hash),
    ]


def members(archive):
    index = {}
    for f in archive.infolist():
        label = Path(f.filename).name
        if not label.endswith(".mzML") and label not in LABEL_FILES:
            continue
        require(label not in index and 0 < f.file_size < 12_000_000, "Unexpected member")
        index[label] = f.filename
    require(LABEL_FILES <= index.keys() and len(index) == 50, "Incomplete dataset")
    return index


def verify(file, label, expected):
    if label.endswith(".zip"):
        with ZipFile(file) as z:
            hashes = {key: sha(z.read(value)) for key, value in members(z).items()}
            actual = digest(hashes)
    else:
        actual = sha(file.read_bytes())
    require(actual == expected, "Data integrity failure for " + label)


def check_inputs(root, methods=None):
    for method in methods or SOURCES:
        for label, _, expected in sources(method):
            verify(root / label, label, expected)


def fetch(root):
    import httpx

    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    with httpx.Client(follow_redirects=True, timeout=180) as client:
        for method in SOURCES:
            for label, url, expected in sources(method):
                target = root / label
                if not target.exists():
                    with TemporaryDirectory(dir=root) as folder:
                        partial = Path(folder) / label
                        with client.stream("GET", url) as response, partial.open("xb") as out:
                            response.raise_for_status()
                            for block in response.iter_bytes():
                                require(out.tell() + len(block) < 170_000_000, "Oversize archive")
                                out.write(block)
                        verify(partial, label, expected)
                        if not target.exists():
                            partial.rename(target)
                verify(target, label, expected)
                print("Verified", label, flush=True)


def col(ref):
    n = 0
    for c in ref:
        if not "A" <= c <= "Z":
            break
        n = n * 26 + ord(c) - 64
    return n


def sheet(blob):
    """The pinned workbooks use sheet 1, with shared or inline strings."""
    with ZipFile(io.BytesIO(blob)) as z:

        def root(name):
            return ET.fromstring(z.read(name))

        strings = []
        if "xl/sharedStrings.xml" in z.namelist():
            strings = [
                "".join(t.text or "" for t in s.iterfind(".//{*}t")) for s in root("xl/sharedStrings.xml")
            ]
        lines = []
        for r in root("xl/worksheets/sheet1.xml").findall(".//{*}row"):
            row = {}
            for cell in r.findall("{*}c"):
                v = cell.findtext("{*}v")
                if v and cell.get("t") == "s":
                    v = strings[int(v)]
                if cell.get("t") == "inlineStr":
                    v = "".join(t.text or "" for t in cell.iterfind(".//{*}t"))
                if v and v.strip():
                    row[col(cell.get("r"))] = v.strip()
            lines.append(row)
        return lines


def binary(node):
    codes = {p.get("accession"): p for p in node.findall("{*}cvParam")}
    kind = "time" if "MS:1000595" in codes else "signal"
    require(kind == "time" or "MS:1000515" in codes, "Unknown mzML array")
    payload = base64.b64decode(node.findtext("{*}binary"))
    if "MS:1000574" in codes:
        payload = zlib.decompress(payload)
    else:
        require("MS:1000576" in codes, "Unsupported compression")
    require(("MS:1000521" in codes) != ("MS:1000523" in codes), "Unsupported float")
    arr = np.frombuffer(payload, dtype="<f4" if "MS:1000521" in codes else "<f8").astype(float)
    if kind == "time":
        unit = codes["MS:1000595"].get("unitAccession")
        require(unit in ("UO:0000031", "UO:0000010"), "Expected minutes or seconds")
        if unit == "UO:0000010":
            arr /= 60
    return kind, arr


def transition(positive, q1, q3):
    return ("+" if positive else "-", round(float(q1), 1), round(float(q3), 1))


def chromatograms(blob):
    result = defaultdict(list)
    for c in ET.fromstring(blob).iterfind(".//{*}chromatogram"):
        terms = {x.get("accession") for x in c.findall("{*}cvParam")}
        if "MS:1001473" not in terms:
            continue
        require(("MS:1000130" in terms) != ("MS:1000129" in terms), "Ambiguous polarity")
        mass = [x.get("value") for x in c.iterfind(".//{*}cvParam") if x.get("accession") == "MS:1000827"]
        require(len(mass) == 2, "Expected a precursor and a product")
        key = transition("MS:1000130" in terms, *mass)
        pieces = dict(binary(n) for n in c.iterfind(".//{*}binaryDataArray"))
        x, y = pieces["time"], pieces["signal"]
        require(len(x) == len(y) == int(c.get("defaultArrayLength")), "Truncated chromatogram")
        result[key].append((int(c.get("index")), x, y))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT)
    parser.add_argument(
        "--download", action="store_true", help="Explicitly download the fixed public files"
    )
    args = parser.parse_args()
    if args.download:
        fetch(args.root)
    else:
        check_inputs(args.root)
        print("Verified 144 public injections and annotation tables")
