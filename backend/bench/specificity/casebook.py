"""Generate a self-contained, local casebook. Never commit generated traces to the repository."""

from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict
from pathlib import Path

from ..interference import assurance, last
from ..mrm.source import digest, require


def casebook(folder, profiles, guarded, released, review):
    src = folder / "lipid"
    summary = json.loads((src / "diagnostic.json").read_text())
    fp = [json.loads(line) for line in (src / "false-reports.ndjson").read_text().splitlines()]
    require(digest(fp) == summary["evidence"] and len(fp) == 43, "Changed historical audit")
    meta, measurements = assurance.read_group(folder, "lipid")
    reference, entries = assurance.read_group(profiles, "lipid")
    require(reference["parent"] == meta["rowsDigest"], "Unrelated profile run")
    final, previous = assurance.read_group(guarded, "lipid")
    shipped, candidates = assurance.read_group(released, "lipid")
    latest, decisions = assurance.read_group(review, "lipid")
    require(
        latest["parent"] == shipped["rowsDigest"] and len(candidates) == len(decisions),
        "Changed review chain",
    )
    require(
        shipped["parent"] == final["rowsDigest"] and len(previous) == len(decisions),
        "Changed release inputs",
    )
    require(
        final["parent"] == reference["rowsDigest"] and len(entries) == len(decisions),
        "Unrelated protected run",
    )
    rows = {r["id"]: r for r in decisions}
    require([r["id"] for r in measurements] == list(rows), "Changed review order")
    versions = {
        **meta["results"],
        **reference["results"],
        **final["results"],
        **shipped["results"],
        **latest["results"],
    }
    for arm in ("G", "EG", "FG", "H", "I", "HG", "J", "K0", "KC", "KR", "K", "L0", "LC", "LR", "L"):
        moves = versions[arm]["natural"]["moves"]
        summary["ablation"][arm] = dict(
            hit=moves["lost"],
            within5=moves["lostGood"],
            spurious=moves["avoidedFP"],
            weakHit=versions[arm]["weak"]["moves"]["lost"],
        )
    cases, _ = last.load("lipid")
    signals = {c.identity: c.signal for c in cases}
    positives = defaultdict(list)
    for c in cases:
        if c.label.positive:
            positives[(c.group, c.target, c.transition)].append(c)

    def signal(key):
        q = signals[key]
        r = rows[key]
        return dict(
            id=key,
            center=q.center,
            x=q.x.tolist(),
            y=q.y.tolist(),
            peak=r["peak"],
            ref=r["label"],
            status=r["arms"]["D"]["status"],
            decision=r["checks"]["L"]["decision"],
        )

    items = []
    for record in fp:
        group = positives[(record["document"], record["target"], record["channel"])]
        control = record["comparisonId"]
        if not control and group:
            near = min(group, key=lambda c: (abs(c.sample - record["sample"]), c.sample))
            control = near.identity
        item = rows[record["id"]]
        record.update(
            profile=item["profile"],
            H=item["checks"]["H"]["decision"],
            I=item["checks"]["I"]["decision"],
            J=item["checks"]["J"]["decision"],
            K0=item["checks"]["K0"]["decision"],
            KC=item["checks"]["KC"]["decision"],
            KR=item["checks"]["KR"]["decision"],
            K=item["checks"]["K"]["decision"],
            L0=item["checks"]["L0"]["decision"],
            LC=item["checks"]["LC"]["decision"],
            LR=item["checks"]["LR"]["decision"],
            L=item["checks"]["L"]["decision"],
            rule=item["checks"]["L"]["reason"],
            G=item["checks"]["G"]["decision"],
            EG=item["checks"]["EG"]["decision"],
            FG=item["checks"]["FG"]["decision"],
        )
        items.append(
            dict(record=record, query=signal(record["id"]), control=signal(control) if control else None)
        )
    return dict(
        items=items,
        diagnosis=summary,
        results={arm: result["natural"] for arm, result in versions.items()},
    )


def render(folder, profiles, guarded, released, review):
    data = casebook(folder, profiles, guarded, released, review)
    with (folder / "lipid" / "decisions.csv").open("w", encoding="utf-8-sig", newline="") as f:
        fields = [
            "id",
            "phenotype",
            "previous",
            "center",
            "rt",
            "offsetMinutes",
            "start",
            "end",
            "area",
            "support",
            "positivePoints",
            "points",
            "zeroCurvature",
            "zeroFraction",
            "legacySNR",
            "localContrast",
            "oldQuality",
            "oldRecommend",
            "warnings",
            "E",
            "reason",
            "F",
            "conflict",
            "supporting",
            "anchors",
            "G",
            "EG",
            "FG",
            "H",
            "I",
            "J",
            "K0",
            "KC",
            "KR",
            "K",
            "L0",
            "LC",
            "LR",
            "L",
            "rule",
            "matchedPositive",
            "matchedHit",
            "positiveMedianRatio",
            "comparisonId",
        ]
        w = csv.writer(f)
        w.writerow(
            fields
            + ["profileReason", "usableRetained", "usableRemoved", "repeatMatches", "comparisonShown"]
        )
        for item in data["items"]:
            r = item["record"]
            v = r["profile"]
            w.writerow(
                [r[k] for k in fields]
                + [
                    v["decision"],
                    v["usableRetained"],
                    v["usableRemoved"],
                    v["repeatMatches"],
                    item["control"]["id"] if item["control"] else None,
                ]
            )
    html = Path(__file__).with_name("casebook.html").read_text()
    encoded = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).replace(
        "<", "\\u003c"
    )
    dest = folder / "lipid" / "index.html"
    dest.write_text(html.replace("__CASES__", encoded), encoding="utf-8")
    return dest


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", required=True, type=Path)
    p.add_argument("--profiles", required=True, type=Path)
    p.add_argument("--guarded", required=True, type=Path)
    p.add_argument("--release", required=True, type=Path)
    p.add_argument("--review", required=True, type=Path)
    args = p.parse_args()
    print(render(args.out, args.profiles, args.guarded, args.release, args.review))
