"""Offline action journal. Re-execute the actual policy, tools, checks and stops.

The only external inputs to historical playback are whitelisted, anonymized
provider choices and their timing/meter receipts. No approval is synthesized.
"""

from __future__ import annotations

import hashlib
import json
import math
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

from app.decisions import Choice

from .authorized import PROFILES, VERSIONS, execute, fingerprint, summarize
from .authorized_cases import HASHES, check, load

CAPTURE = Path(__file__).parent / "fixtures" / "authorized_capture.ndjson"
CHECKSUM = "ad824ac9b874c789822bcc8a6ea957e54dbeea5b3b7fc1691a7d763eefd5d332"
FIRST = {
    "development": "initial",
    "transfer": "bounded",
    "audit": "selective",
    "interaction": "selective",
    "mirror": "aware",
}


def sha(value):
    def clean(x):
        if isinstance(x, float):
            check(math.isfinite(x), "Bad number")
            return round(x, 8) or 0
        if isinstance(x, list):
            return [clean(y) for y in x]
        if isinstance(x, dict):
            return {k: clean(v) for k, v in x.items()}
        return x

    return hashlib.sha256(
        json.dumps(clean(value), sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def ndjson(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def compact(folder):
    info = json.loads((folder / "summary.json").read_text())
    rows = ndjson(folder / "rows.ndjson")
    groups = defaultdict(list)
    entries = []
    for r in rows:
        label = r["version"] + "/" + r["profile"]
        groups[label].append(r)
        decisions = []
        for c, m in zip(r["choices"], r["receipts"], strict=True):
            check(m["origin"] in {"live", "reuse"}, "Do not publish simulated generations")
            decisions.append(
                dict(
                    choice={
                        k: c[k]
                        for k in (
                            "model",
                            "action",
                            "problem",
                            "requested",
                            "usage",
                            "durationMs",
                            "costUsd",
                        )
                    },
                    receipt=m,
                )
            )
        entries.append(
            {"id": r["id"], "group": label, "wallMs": r["wallMs"], "calls": decisions, "verify": sha(r)}
        )
    check({name: summarize(rr) for name, rr in groups.items()} == info["summary"], "Changed summary")
    header = {k: info[k] for k in ("suite", "hash", "source", "counts", "limit", "thinking")}
    header["groups"] = list(info["summary"])
    header["attempts"] = ndjson(folder / "attempts.ndjson")
    header["summaryHash"] = sha(info["summary"])
    return header, entries


def records():
    raw = CAPTURE.read_bytes()
    check(hashlib.sha256(raw).hexdigest() == CHECKSUM, "Changed published capture")
    tokens = iter(map(json.loads, raw.splitlines()))
    for header in tokens:
        n = len(load(header["suite"])) * len(header["groups"])
        yield header, [next(tokens) for _ in range(n)]


def verify_batch(header, entries):
    suite = header["suite"]
    cases = load(suite)
    check(header["hash"] == HASHES[suite], "Different reference data")
    names = header["groups"]
    check(
        names and len(names) == len(set(names)) and len(entries) == len(cases) * len(names),
        "Incomplete run",
    )
    ledger = header["attempts"]
    check(header["source"] == ("live" if ledger else "none"), "Unexpected generation source")
    counts = Counter()
    groups = {k: [] for k in names}
    seen = {}
    reservations = []
    with tempfile.TemporaryDirectory() as folder:
        for i, record in enumerate(entries):
            case = cases[i // len(names)]
            name = record["group"]
            check(
                name in groups and len(groups[name]) == i // len(names) and record["id"] == case["id"],
                "Wrong or duplicate case",
            )
            version, profile = name.split("/")
            check(version in VERSIONS and profile in PROFILES, "Unknown method")
            readings = iter(record["calls"])

            def answer(ticket, turn, provider, readings=readings, case=case, name=name):
                event = next(readings, None)
                check(event is not None, "Missing generation")
                pick = Choice.model_validate({**event["choice"], "decisionId": ticket.id})
                receipt = event["receipt"]
                sig = fingerprint(ticket, provider, pick.model, header["thinking"])
                meta = {"id": case["id"], "turn": turn, "provider": provider, "digest": sig}
                check(all(receipt[k] == v for k, v in meta.items()), "Request digest or position changed")
                key = (case["id"], turn, provider, sig)
                if receipt["origin"] == "live":
                    check(receipt["from"] == name and key not in seen, "Duplicate inference")
                    counts[provider] += 1
                    seen[key] = (name, event["choice"])
                    reservations.append({**meta, "group": name})
                else:
                    check(
                        receipt["origin"] == "reuse"
                        and seen.get(key) == (receipt["from"], event["choice"]),
                        "Reuse without a matching live receipt",
                    )
                return pick, receipt

            row = execute(case, version, profile, folder, answer)
            check(next(readings, None) is None, "Unused inference")
            row["wallMs"] = record["wallMs"]
            check(0 <= row["wallMs"] and math.isfinite(row["wallMs"]), "Invalid elapsed time")
            check(sha(row) == record["verify"], f"Trace changed for {suite}/{name}/{case['id']}")
            groups[name].append(row)
    check(
        ledger == reservations
        and header["counts"] == dict(counts)
        and all(v <= header["limit"] <= 96 for v in counts.values()),
        "Unmatched request reservations",
    )
    check(
        sha({name: summarize(items) for name, items in groups.items()}) == header["summaryHash"],
        "Summary changed",
    )
    return groups


def collect(sources, *, published=False):
    details = defaultdict(dict)
    provider_stats = {}
    total = 0
    headers = []
    for h, entries in sources:
        suite = h["suite"]
        check(not set(details[suite]).intersection(h["groups"]), "Do not merge repeated tests")
        result = verify_batch(h, entries)
        headers.append(h)
        details[suite].update(result)
        total += len(entries)
        for event in entries:
            for item in event["calls"]:
                rec = item["receipt"]
                pick = item["choice"]
                if rec["origin"] != "live" or not pick["requested"]:
                    continue
                stat = provider_stats.setdefault(
                    rec["provider"], dict(model=pick["model"], requests=0, input=0, output=0, unmetered=0)
                )
                check(stat["model"] == pick["model"], "Do not combine different models")
                stat["requests"] += 1
                if pick["usage"]:
                    for k in ("input", "output"):
                        stat[k] += pick["usage"][k]
                else:
                    stat["unmetered"] += 1
        print(suite, "replayed", len(entries), flush=True)
    if published:
        check(total == 2032 and set(details) == set(HASHES), "Incomplete historical runs")
    stats = {}
    for suite, batch in details.items():
        stats[suite] = {}
        for group, rows in batch.items():
            version, profile = group.split("/")
            status = "repeat"
            if published and VERSIONS.index(version) <= VERSIONS.index(FIRST[suite]):
                status = "candidate" if version == FIRST[suite] else "baseline"
            stats[suite][group] = {"stage": status, "metrics": summarize(rows)}
    return {
        "runs": details,
        "summary": stats,
        "providers": provider_stats,
        "count": total,
        "published": published,
        "batches": headers,
    }
