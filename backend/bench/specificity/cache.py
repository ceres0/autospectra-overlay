"""Read an explicit WIFF cache option without loosening physical run identity."""

from __future__ import annotations

import xml.etree.ElementTree as ET
from zipfile import ZipFile

from ..interference import skyline
from ..mrm.source import require
from .mixed import mixed_document


def link_option(doc, groups):
    suffix = "?centroid_ms2=true"
    out = {}
    used = set()
    for rep in doc.findall(".//replicate"):
        files = rep.findall("sample_file")
        name = rep.get("name")
        require(name and name not in out and len(files) == 1, "Ambiguous replicate")
        key = files[0].get("file_path")
        fields = key.split("|")
        require(
            len(fields) == 3 and fields[0].lower().endswith(".wiff") and fields[1] and fields[2].isdigit(),
            "Need complete WIFF path, subsample and index",
        )
        require(
            key not in groups and key + suffix in groups and key not in used,
            "Unknown or aliased WIFF record",
        )
        used.add(key)
        out[name] = groups[key + suffix]
    require(len(out) == len(groups), "Incomplete cache join")
    return out


def unpack_document(path):
    if path.name.startswith("matrix"):
        return mixed_document(path)
    if path.name != "mito0.sky.zip":
        return skyline.unpack_document(path)
    # The pinned XML omits one literal cache parameter on every entry. No path edits,
    # approximate joins, title matching or relying on the cache order.
    with ZipFile(path) as z:

        def member(suffix):
            entries = [p for p in z.infolist() if p.filename.endswith(suffix)]
            require(len(entries) == 1 and entries[0].file_size < 200_000_000, "Invalid document member")
            return z.read(entries[0])

        doc = ET.fromstring(member(".sky"))
        require(doc.find(".//measured_results").get("time_normal_area") == "true", "Wrong area unit")
        groups = skyline.read_cache(member(".skyd"))
    return doc, link_option(doc, groups)
