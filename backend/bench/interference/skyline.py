"""Narrow, read-only adapter for the pinned Skyline v13, v14 and v18 caches.

See LabKey targetedms/parser/skyd and ProteoWizard ChromatogramGroupData.proto.
Only the time and intensity series are decoded. Stored automatic peak tables are
skipped. Cache file paths are only used for an exact in-memory foreign key.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import struct
import xml.etree.ElementTree as ET
import zlib
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import numpy as np

from ..mrm.baseline import ROOT
from ..mrm.source import require

DEFAULT = ROOT / "raw_data/skyline-holdout-20261230"
SOURCES = json.loads(Path(__file__).with_name("sources.json").read_text())
FOOTER = struct.Struct("<5iqiiqiqiiqiqiqiq")
GROUP = struct.Struct("<6i4H4B2Hdqifff")


def checked(key, root=DEFAULT):
    meta = SOURCES[key]
    path = root / meta["file"]
    with path.open("rb") as stream:
        require(
            hashlib.file_digest(stream, "sha256").hexdigest() == meta["sha256"], "Incorrect public input"
        )
    return path


def fetch(root):
    import httpx

    root.mkdir(mode=0o700, exist_ok=True, parents=True)
    for name, source in SOURCES.items():
        path = root / source["file"]
        if not path.exists():
            with TemporaryDirectory(dir=root) as folder:
                tmp = Path(folder) / path.name
                with (
                    httpx.stream("GET", source["source"], timeout=240, follow_redirects=True) as response,
                    tmp.open("xb") as out,
                ):
                    response.raise_for_status()
                    for block in response.iter_bytes():
                        require(out.tell() + len(block) < 20_000_000, "Oversize input")
                        out.write(block)
                checked(name, Path(folder))
                if not path.exists():
                    tmp.rename(path)
        checked(name, root)
        print("Verified", name, flush=True)


def varint(buf, offset):
    number = 0
    for step in range(10):
        require(offset < len(buf), "Short protobuf integer")
        byte = buf[offset]
        offset += 1
        number |= (byte & 127) << (7 * step)
        if byte < 128:
            return number, offset
    raise ValueError("Long protobuf integer")


def fields(buf):
    """Parse the primitive wire types encountered in the pinned packed arrays."""
    pos = 0
    while pos < len(buf):
        tag, pos = varint(buf, pos)
        code = tag & 7
        if code == 0:
            v, pos = varint(buf, pos)
        else:
            if code == 2:
                size, pos = varint(buf, pos)
            else:
                require(code in (1, 5), "Unsupported wire type")
                size = 8 if code == 1 else 4
            require(pos + size <= len(buf), "Truncated field")
            v = buf[pos : pos + size]
            pos += size
        yield tag >> 3, v


def decode(buf, count, points, raw):
    if not raw:
        n = points * (1 + count)
        require(n > 0 and 4 * n <= len(buf), "Incomplete float matrix")
        values = np.frombuffer(buf, dtype="<f4", count=n).reshape(count + 1, points)
        return [(values[0], row) for row in values[1:]]
    times = []
    traces = []
    for field, part in fields(buf):
        if field == 1:
            times.append(np.frombuffer(dict(fields(part)).get(1, b""), dtype="<f4"))
        elif field == 3:
            measure = dict(fields(part))
            traces.append((measure.get(1, 0) - 1, np.frombuffer(measure.get(2, b""), dtype="<f4")))
    require(len(traces) == count, "Chromatogram count mismatch")
    require(all(0 <= i < len(times) and len(times[i]) == len(y) for i, y in traces), "Mismatched raw scans")
    return [(times[i], y) for i, y in traces]


@dataclass(frozen=True)
class Trace:
    precursor: float
    product: float
    negative: bool
    x: np.ndarray
    y: np.ndarray
    group: int
    index: int


def read_cache(blob):
    v = FOOTER.unpack_from(blob, -FOOTER.size)
    require(
        (v[11], v[1], v[2], v[3]) in {(13, 24, 72, 52), (14, 24, 72, 60), (18, 24, 68, 68)},
        "Unsupported Skyline cache layout",
    )
    files = []
    pos = v[-1]
    for _ in range(v[-2]):
        size = struct.unpack_from("<i", blob, pos + 8)[0]
        instrument = struct.unpack_from("<i", blob, pos + 20)[0]
        if v[11] >= 14:
            instrument += sum(struct.unpack_from("<ii", blob, pos + 52))
        pos += v[3]
        require(0 < size < 8192 and instrument >= 0, "Unsupported file record")
        files.append(blob[pos : pos + size].decode("utf-8"))
        pos += size + instrument
    require(len(set(files)) == len(files), "Duplicate cache file")
    by_file = defaultdict(list)
    for k in range(v[-4]):
        start = v[-3] + k * v[2]
        if v[11] == 18:
            h = struct.unpack_from("<dq7i3f3H", blob, start)
            parent, loc, rawsize = abs(h[0]), h[1], h[2]
            first, points, size = h[3], h[7], h[8]
            count, run = h[12], h[14]
            flags = (0x80 if h[13] & 0x20 else 0) | (0x40 if h[0] < 0 else 0)
        else:
            h = GROUP.unpack_from(blob, start)
            first, points, size = h[1], h[4], h[5]
            flags, run, count = h[6], h[7], h[9]
            parent, loc, rawsize = abs(h[16]), h[17], h[18]
        if not parent:
            continue
        require(
            run < len(files) and 0 <= first <= v[-6] - count and 0 < size <= len(blob) - loc and loc >= 0,
            "Bad scan block",
        )
        require(0 < rawsize <= 32_000_000, "Unexpected record length")
        b = blob[loc : loc + size]
        if len(b) != rawsize:
            inflater = zlib.decompressobj()
            b = inflater.decompress(b, rawsize + 1)
            require(inflater.eof and len(b) == rawsize, "Unpacked length mismatch")
        for j, (x, y) in enumerate(decode(b, count, points, flags & 0x80)):
            mz, step = struct.unpack_from("<d14xh", blob, v[-5] + 24 * (first + j))
            if step == 0:
                by_file[files[run]].append(Trace(parent, abs(mz), bool(flags & 0x40), x, y, k, j))
    return by_file


def read_document(source, root=DEFAULT):
    return unpack_document(checked(source, root))


def unpack_document(path):
    with ZipFile(path) as z:

        def member(extension):
            parts = [p for p in z.infolist() if p.filename.endswith(extension)]
            require(len(parts) == 1 and parts[0].file_size < 200_000_000, "Unexpected document member")
            return z.read(parts[0])

        doc = ET.fromstring(member(".sky"))
        grouped = read_cache(member(".skyd"))
    require(doc.find(".//measured_results").get("time_normal_area") == "true", "Unexpected units")
    by_name = {}
    for rep in doc.findall(".//replicate"):
        files = rep.findall("sample_file")
        require(len(files) == 1 and rep.get("name") not in by_name, "Ambiguous replicate")
        path = files[0].get("file_path")
        require(path in grouped, "Unknown cache file")
        by_name[rep.get("name")] = grouped[path]
    require(len(by_name) == len(grouped), "Incomplete replicate join")
    return doc, by_name


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT)
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    if args.download:
        fetch(args.root)
    for group in SOURCES:
        checked(group, args.root)
    print("Verified", len(SOURCES), "archive and metadata hashes")
