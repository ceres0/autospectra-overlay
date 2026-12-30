"""Explicit, bounded downloads of the pinned external validation files only."""

from __future__ import annotations

import argparse
import hashlib
import json
import struct
import zlib
from pathlib import Path
from tempfile import TemporaryDirectory

from ..mrm.baseline import ROOT
from ..mrm.source import require

EXTERNAL = ROOT / "raw_data/independent-interference"
FILES = json.loads(Path(__file__).with_name("external.json").read_text())
PANELS = ("korea", "isas", "fleury")


def verified_record(tag, root=EXTERNAL):
    meta = FILES[tag]
    path = root / meta["file"]
    with path.open("rb") as f:
        require(hashlib.file_digest(f, "sha256").hexdigest() == meta["sha256"], "Data mismatch: " + tag)
    return path


def fetch_member(meta, dest):
    import httpx

    pos = meta["offset"]
    size = meta["compressed"]
    last = pos + size + 255
    headers = {"Range": f"bytes={pos}-{last}", "Accept-Encoding": "identity"}
    with httpx.stream(
        "GET", meta["source"], headers=headers, follow_redirects=True, timeout=270
    ) as response:
        require(
            response.status_code == 206
            and response.headers.get("content-range") == f"bytes {pos}-{last}/{meta['archiveSize']}",
            "This source requires byte-range support",
        )
        blob = response.read()
    require(
        blob[:4] == b"PK\x03\x04" and int.from_bytes(blob[8:10], "little") == 8, "Not the pinned ZIP entry"
    )
    names, extra = struct.unpack_from("<HH", blob, 26)
    require(blob[30 : 30 + names].decode() == meta["member"], "Wrong member")
    start = 30 + names + extra
    inflater = zlib.decompressobj(-15)
    raw = inflater.decompress(blob[start : start + size], meta["expanded"] + 1)
    require(
        inflater.eof and len(raw) == meta["expanded"] and zlib.crc32(raw) == meta["crc"], "Truncated table"
    )
    dest.write_bytes(raw)


def fetch(name, root=EXTERNAL):
    import httpx

    info = FILES[name]
    path = root / info["file"]
    if not path.exists():
        root.mkdir(mode=0o700, exist_ok=True, parents=True)
        with TemporaryDirectory(dir=root) as folder:
            tmp = Path(folder) / path.name
            if "member" in info:
                fetch_member(info, tmp)
            else:
                with (
                    httpx.stream("GET", info["source"], timeout=240, follow_redirects=True) as response,
                    tmp.open("xb") as out,
                ):
                    response.raise_for_status()
                    for block in response.iter_bytes():
                        require(out.tell() + len(block) < 30_000_000, "Unexpected size")
                        out.write(block)
            verified_record(name, Path(folder))
            if not path.exists():
                tmp.rename(path)
    return verified_record(name, root)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--source", choices=["all", "eic", *PANELS], default="all")
    args = parser.parse_args()
    for name, meta in FILES.items():
        if (
            args.source == "all"
            or (args.source == "eic" and "member" in meta)
            or name.startswith(args.source)
        ):
            (fetch if args.download else verified_record)(name)
            print("Verified", name, flush=True)
