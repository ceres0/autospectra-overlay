"""Post hoc forensic checks. Nothing in this module is imported by prediction.

The fixed MassHunter PDF draws selected regions as green vector polygons, extra
regions in yellow and prints the selected RT and area. Use both axes' actual
tick labels. The bottom edge frequently denotes a nonzero response.
"""

from __future__ import annotations

import argparse
import io
import json
import re
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

import numpy as np

from ..mrm import candidates, evaluate, mrmhub
from ..mrm.source import digest, require, sha

DOCUMENT = "Dataset4/AgilentRawFiles_MassHunterQuant/Dataset-4_PeakIntegration_MassHunter.pdf"
HASH = "638cbe64a755e1fe210b4d7d0b992cd5e04d658e66a2361eb70d40ff95cc192c"


def geometry(page, slot):
    left = 36 + slot % 3 * 256
    dy = slot // 3 * 239

    def inside(x, y):
        return left < x < left + 256 and 79 + dy < y < 318 + dy

    labels, curves, lines = page
    words = [(w, x, y) for w, x, y in labels if inside(x, y)]
    header = " ".join(w for w, x, y in words if y < dy + 100)
    key = re.search(r"Area=([\d.eE+-]+) RT=([\d.]+)", header)
    if not key:
        return None
    area, rt = map(float, key.groups())
    polygons = [(color, pts) for color, pts in curves if inside(*pts[0])]
    selected = [np.array(pts) for color, pts in polygons if color[1] > max(color[0], color[2])]
    if not selected:
        return None
    require(len(selected) == 1, "Ambiguous green polygon")
    numeric = [(float(w), x, y) for w, x, y in words if re.fullmatch(r"\d+(?:\.\d+)?", w)]
    xlabels = [(x, v) for v, x, y in numeric if y > dy + 303]
    ticks = [y for a, b, y, z in lines if inside(a, y) and abs(z - y) < 0.01 and 1 < b - a < 5]
    ylabels = [
        (min(ticks, key=lambda tick: abs(tick - y - 4)), v)
        for v, x, y in numeric
        if dy + 97 < y < dy + 300 and x < left + 38
    ]
    require(len(xlabels) >= 3 and len(ylabels) >= 3, "Insufficient tick labels")
    tx, dx = np.polyfit(*zip(*xlabels, strict=True), 1)
    ty, dy = np.polyfit(*zip(*ylabels, strict=True), 1)
    power = re.search(r"x10(\d)", header)
    multiplier = 10 ** int(power[1]) if power else 1.0
    polygon = selected[0]
    # The last three vertices are right baseline, left baseline and closure.
    start, end = polygon[[-2, -3], 0] * tx + dx
    b0, b1 = (polygon[[-2, -3], 1] * ty + dy) * multiplier
    require(start < end and tx > 0 and ty < 0, "Invalid plot geometry")
    return dict(
        area=area,
        rt=rt,
        start=float(start),
        end=float(end),
        leftY=float(b0),
        rightY=float(b1),
        regions=len(polygons),
    )


def plots(root=mrmhub.ROOT):
    import pdfplumber

    mrmhub.check(root / mrmhub.ARCHIVE, mrmhub.INPUTS[mrmhub.ARCHIVE][1])
    with ZipFile(root / mrmhub.ARCHIVE) as z:
        blob = z.read(DOCUMENT)
    require(sha(blob) == HASH, "Incorrect report")
    output = []
    with pdfplumber.open(io.BytesIO(blob)) as pdf:
        require(len(pdf.pages) == 150, "Incorrect report layout")
        for number, page in enumerate(pdf.pages, 1):
            primitives = (
                [(w["text"], (w["x0"] + w["x1"]) / 2, w["top"]) for w in page.extract_words()],
                [(c["non_stroking_color"], c["pts"]) for c in page.curves if c["fill"]],
                [(s["x0"], s["x1"], s["top"], s["bottom"]) for s in page.lines],
            )
            for slot in range(6):
                box = geometry(primitives, slot)
                if box:
                    output.append(dict(page=number, cell=slot + 1, **box))
            page.close()
    return output


def match_plot(c, panels):
    choices = [v for v in panels if v["area"] == c.area and abs(v["rt"] - c.rt) <= 0.00055]
    require(len(choices) == 1, "No unique RT and area match")
    b = choices[0]
    i, j = [int(np.argmin(abs(c.signal.x - b[k]))) for k in ["start", "end"]]
    require(i < j, "Unresolved diagram limits")
    return {**b, "left": i, "right": j}


def area(signal, edges, background):
    """Apply a frozen baseline to any bounds. Extend a flat endpoint outside its support."""
    a, b = edges["left"], edges["right"]
    x, y = signal.x[a : b + 1], signal.y[a : b + 1]
    t = signal.x[[background["left"], background["right"]]]
    base = np.interp(x, t, [background["leftY"], background["rightY"]])
    return float(np.trapezoid(np.maximum(0, y - base), x) * 60)


def differences(c, plot, old):
    sig = c.signal
    i, j = plot["left"], plot["right"]
    raw = {**plot, "leftY": sig.y[i], "rightY": sig.y[j]}
    both = area(sig, plot, plot)
    result = {"diagram": both, "diagramRawChord": area(sig, plot, raw)}
    if old is not None:
        result.update(
            automatic=area(sig, old, old),
            boundsOnly=area(sig, plot, old),
            backgroundOnly=area(sig, old, plot),
        )
        require(np.isclose(result["automatic"], old["area"], rtol=1e-9, atol=1e-9), "Baseline mismatch")
    return {k: 100 * (a / c.area - 1) for k, a in result.items()}


def percentiles(x):
    return {
        "n": len(x),
        "within5": sum(abs(a) <= 5 + 1e-10 for a in x),
        "medianAPE": float(np.median(np.abs(x))) if x else None,
        "over": sum(a > 5 + 1e-10 for a in x),
        "under": sum(a < -5 - 1e-10 for a in x),
    }


def assess(c, plot, options, decision):
    k = decision["peak"]
    old = k["integral"] if k else None
    choice = next((p for p in options if k and p["apex"] == k["apex"]), None)
    matched = k and abs(k["rt"] - c.rt) <= 0.1 + 1e-12
    outcome = "hit" if matched else "wrong" if k else "miss"
    record = {
        "id": f"Hub-{c.injection:02d}-{c.target:03d}",
        "target": c.target,
        "expected": c.signal.center,
        "referenceRT": c.rt,
        "referenceArea": c.area,
        "plot": plot,
        "standard": k,
        "outcome": outcome,
        "candidates": len(options),
        "anyNearby": any(abs(p["rt"] - c.rt) <= 0.1 + 1e-12 for p in options),
        "signedErrors": differences(c, plot, old if matched else None),
    }
    if matched:
        best = min(abs(w["area"] / c.area - 1) for w in choice["windows"])
        record["bestPossibleError"] = best * 100
        record["leftOverhang"] = float(c.signal.x[plot["left"]] - old["start"])
        record["rightOverhang"] = float(old["end"] - c.signal.x[plot["right"]])
    return record


def summarize(rows):
    hit = [r for r in rows if r["outcome"] == "hit"]
    lost = [r for r in rows if r["outcome"] != "hit"]
    failures = [r for r in hit if abs(r["signedErrors"]["automatic"]) > 5 + 1e-10]
    changes = {
        k: percentiles([r["signedErrors"][k] for r in hit])
        for k in ("automatic", "boundsOnly", "backgroundOnly", "diagram", "diagramRawChord")
    }
    return {
        "records": len(rows),
        "decisions": dict(Counter(r["outcome"] for r in rows)),
        "unmatchedWithCandidate": sum(r["anyNearby"] for r in lost),
        "oracleAgreement": sum(r["bestPossibleError"] <= 5 + 1e-10 for r in hit),
        "edgeOverrun60ms": sum(r["rightOverhang"] > 0.001 or r["leftOverhang"] > 0.001 for r in failures),
        "rightOverrun3s": sum(r["rightOverhang"] > 0.05 for r in failures),
        "leftOverrun3s": sum(r["leftOverhang"] > 0.05 for r in failures),
        "matched": changes,
        "allDiagram": percentiles([r["signedErrors"]["diagram"] for r in rows]),
        "allDiagramRawChord": percentiles([r["signedErrors"]["diagramRawChord"] for r in rows]),
    }


def run(out):
    require(not out.exists(), "Use a new directory")
    data, _ = mrmhub.load()
    panels = plots()
    geometry_by_entry = [match_plot(c, panels) for c in data]
    require(
        len(set((v["page"], v["cell"]) for v in geometry_by_entry)) == len(data) == len(panels),
        "Duplicate panel",
    )
    pairs = [
        (c, v) for c, v in zip(data, geometry_by_entry, strict=True) if c.manual and c.panel == "analyte"
    ]
    signals = [c.signal for c, v in pairs]
    seeds = candidates.bridge(signals)
    decisions = evaluate.forecast(signals, [json.loads(evaluate.MODEL.read_text())])
    records = [
        assess(c, v, opts, result[1]) for (c, v), opts, result in zip(pairs, seeds, decisions, strict=True)
    ]
    summary = {
        "diagramDigest": HASH,
        "paired": len(panels),
        "recordDigest": digest(records),
        "all": summarize(records),
        "targets": {
            key: summarize([r for r in records if r["target"] == key])
            for key in sorted({r["target"] for r in records})
        },
    }
    out.mkdir(mode=0o700, parents=True)
    (out / "manual.json").write_text(json.dumps(records, allow_nan=False, indent=2))
    (out / "summary.json").write_text(json.dumps(summary, allow_nan=False, indent=2))
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    print(json.dumps(run(parser.parse_args().out)["all"], indent=2))
