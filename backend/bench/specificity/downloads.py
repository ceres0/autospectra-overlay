"""Small ranged reads for the public-archive endpoint. Verify bytes before any parsing."""

from __future__ import annotations

from pathlib import Path
from tempfile import TemporaryDirectory

import httpx

from ..mrm.source import require
from . import source


def transfer(client, meta, path, block=2 * 1024 * 1024):
    total = meta["bytes"]
    with path.open("xb") as f:
        while f.tell() < total:
            start = f.tell()
            end = min(total, start + block) - 1
            for attempt in range(3):
                try:
                    headers = {"Range": f"bytes={start}-{end}", "Accept-Encoding": "identity"}
                    with client.stream("GET", meta["source"], headers=headers) as response:
                        response.raise_for_status()
                        if response.status_code == 206:
                            require(
                                response.headers.get("content-range") == f"bytes {start}-{end}/{total}",
                                "Unexpected archive range",
                            )
                            limit = end + 1
                        else:
                            require(
                                start == 0 and response.status_code == 200, "Server ignored partial request"
                            )
                            limit = total
                        for chunk in response.iter_bytes():
                            require(f.tell() + len(chunk) <= limit, "Oversize archive block")
                            f.write(chunk)
                        require(f.tell() == limit, "Truncated archive block")
                    break
                except httpx.TransportError:
                    f.seek(start)
                    f.truncate()
                    if attempt == 2:
                        raise


def acquire(name, root=source.DEFAULT):
    meta = source.INDEX[name]
    path = root / meta["file"]
    if not path.exists():
        root.mkdir(mode=0o700, exist_ok=True, parents=True)
        with TemporaryDirectory(dir=root) as folder:
            target = Path(folder) / path.name
            with httpx.Client(timeout=240, follow_redirects=True) as client:
                transfer(client, meta, target)
            source.verified(name, Path(folder))
            if not path.exists():
                target.rename(path)
    return source.verified(name, root)
