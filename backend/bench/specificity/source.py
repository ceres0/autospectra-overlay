"""Read-only downloads of pinned, public Skyline documents. No archives are extracted."""

from __future__ import annotations

import argparse
import hashlib
import json
import xml.etree.ElementTree as ET
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from ..interference.corpus import physical_files
from ..mrm.baseline import ROOT
from ..mrm.source import require

INDEX = json.loads(Path(__file__).with_name("sources.json").read_text())
DEFAULT = ROOT / "raw_data/weak-peak-20261230"
PHASES = ("dev", "primary", "mito", "transfer", "reserve", "final")


def verified(name, root=DEFAULT):
    meta = INDEX[name]
    path = root / meta["file"]
    with path.open("rb") as stream:
        require(
            path.stat().st_size == meta["bytes"]
            and hashlib.file_digest(stream, "sha256").hexdigest() == meta["sha256"],
            f"Unexpected public archive for {name}",
        )
    return path


def fetch(name, root=DEFAULT):
    import httpx

    item = INDEX[name]
    path = root / item["file"]
    if not path.exists():
        root.mkdir(mode=0o700, exist_ok=True, parents=True)
        with TemporaryDirectory(dir=root) as folder:
            dest = Path(folder) / path.name
            with (
                httpx.stream("GET", item["source"], follow_redirects=True, timeout=420) as res,
                dest.open("xb") as stream,
            ):
                res.raise_for_status()
                for block in res.iter_bytes():
                    require(stream.tell() + len(block) <= item["bytes"], "Public file larger than expected")
                    stream.write(block)
            verified(name, Path(folder))
            if not path.exists():
                dest.rename(path)
    return verified(name, root)


def keys(stage):
    names = [k for k, v in INDEX.items() if v["stage"] == stage]
    require(bool(names), "Unknown study phase")
    return names


def identities(path, document=None):
    with ZipFile(path) as archive:
        entries = [p for p in archive.infolist() if p.filename.endswith(".sky")]
        require(len(entries) == 1 and entries[0].file_size < 200_000_000, "Unexpected XML entry")
        xml = archive.read(entries[0])
        if document is not None:
            require(hashlib.sha256(xml).hexdigest() == document, "Changed screened Skyline document")
        doc = ET.fromstring(xml)
    return physical_files(doc)


def disjoint(root=DEFAULT, prior=(), *, through="final"):
    """File identities never leave this process. Names are checked even across calibration splits."""
    existing = set()
    for path in prior:
        existing.update(identities(path))
    counts = {}
    stages = PHASES[: PHASES.index(through) + 1]
    for name, info in INDEX.items():
        if info["stage"] not in stages:
            continue
        files = identities(verified(name, root), info["document"])
        require(files and files.isdisjoint(existing), f"Overlapping inputs for {name}")
        counts[name] = len(files)
        existing.update(files)
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    for key in INDEX:
        (fetch if args.download else verified)(key)
        print("Verified", key, flush=True)
    print(disjoint())
