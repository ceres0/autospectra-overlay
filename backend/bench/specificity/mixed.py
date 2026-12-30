"""Strictly read mixed-target entries and the pinned v15 variant of the v14 file header.

See LabKey targetedms 589f801, parser/skyd/CachedFileHeaderStruct.java (importTime)
and ChromGroupHeaderInfo.java (unchanged v5..17 group layout). All operations in memory.
"""

from __future__ import annotations

import struct
import xml.etree.ElementTree as ET
from collections import Counter
from zipfile import ZipFile

from ..interference import corpus, last, skyline
from ..mrm.source import require


def channels(doc):
    if not (doc.findall(".//molecule") and doc.findall(".//peptide")):
        return last.channels(doc)
    result = []
    targets = (node for node in doc.iter() if node.tag in ("peptide", "molecule"))
    for k, node in enumerate(targets, 1):
        index = 0
        for parent in node.findall("precursor"):
            for tr in parent.findall("transition"):
                index += 1
                result.append(corpus.channel(k, index, parent, tr, None))
    require(len(result) == len(doc.findall(".//transition")), "Unresolved mixed transition")
    return result


def file_records(blob):
    fields = list(skyline.FOOTER.unpack_from(blob, -skyline.FOOTER.size))
    require((fields[11], fields[1], fields[2], fields[3]) == (15, 24, 72, 68), "Unknown cache version")
    start = fields[-1]
    end = len(blob) - skyline.FOOTER.size
    require(0 < start < end and 0 < fields[-2] < 10000, "Invalid cache file segment")
    output = bytearray(blob[:start])
    for _ in range(fields[-2]):
        require(start + 68 <= end, "Missing import field")
        size = struct.unpack_from("<i", blob, start + 8)[0]
        instrument = struct.unpack_from("<i", blob, start + 20)[0]
        sample, serial = struct.unpack_from("<2i", blob, start + 52)
        stop = start + 68 + size + instrument + sample + serial
        require(
            0 < size < 8192 and min(instrument, sample, serial) >= 0 and stop <= end,
            "Unexpected file lengths",
        )
        output.extend(blob[start : start + 60])
        output.extend(blob[start + 68 : stop])
        start = stop
    require(start == end, "Unknown data after cached file metadata")
    fields[3], fields[11] = 60, 14
    output.extend(skyline.FOOTER.pack(*fields))
    return bytes(output)


def unique_replicates(doc, groups, expected):
    elements = doc.findall(".//replicate")
    paths = []
    for rep in elements:
        files = rep.findall("sample_file")
        require(len(files) == 1, "Multi-file replicate not supported")
        paths.append(files[0].get("file_path"))
    count = Counter(paths)
    aliases = [i for i, key in enumerate(paths, 1) if count[key] > 1]
    require(aliases == expected, "Unexpected duplicate run")
    require(set(paths) == set(groups), "Mismatched mixed archive")
    # Remove every aliased replicate from run selection before deciding calibration roles.
    kept = {}
    for rep, key in zip(elements, paths, strict=True):
        if count[key] > 1:
            doc.find(".//measured_results").remove(rep)
            continue
        name = rep.get("name")
        require(name and name not in kept, "Duplicate replicate identity")
        kept[name] = groups[key]
    return kept


def mixed_document(path):
    with ZipFile(path) as z:

        def read(ext):
            entries = [i for i in z.infolist() if i.filename.endswith(ext)]
            require(len(entries) == 1 and entries[0].file_size < 50_000_000, "Unexpected document member")
            return z.read(entries[0])

        doc = ET.fromstring(read(".sky"))
        require(doc.find(".//measured_results").get("time_normal_area") == "true", "Unknown area units")
        raw = read(".skyd")
    version = skyline.FOOTER.unpack_from(raw, -skyline.FOOTER.size)[11]
    groups = skyline.read_cache(raw if version == 18 else file_records(raw))
    return doc, unique_replicates(doc, groups, [16, 28] if path.name == "matrix03.sky.zip" else [])
