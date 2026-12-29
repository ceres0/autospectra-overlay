"""Portable action-only evidence for the frozen synthetic suites. Never opens a client."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

from .priorities import load_cases, require

ARCHIVE = Path(__file__).parent / "fixtures" / "priority_capture.ndjson"
CHECKSUM = "55a4d16e3d52e2b995ee53b175e20c0409c910a45529ae34097129c8bcf46e34"
REPLAY_FIELDS = ("status", "steps", "replans", "tools", "snapshots", "proposals")


def result_digest(row):
    """Allow insignificant last-bit variation in the floating-point tool outputs."""

    def normalize(v):
        if isinstance(v, float):
            require(math.isfinite(v), "Invalid numerical value")
            return round(v, 8) or 0
        if isinstance(v, list):
            return [normalize(x) for x in v]
        if isinstance(v, dict):
            return {k: normalize(x) for k, x in v.items()}
        return v

    values = {k: row[k] for k in REPLAY_FIELDS}
    return hashlib.sha256(json.dumps(normalize(values), sort_keys=True).encode()).hexdigest()


def encode(meta, rows, entries):
    """Keep actions and meters but omit samples, observations, IDs of real tasks, and results."""
    reasons = sorted({route["reason"] for row in rows for route in row["routes"]})
    messages = sorted({row["message"] for row in rows})
    summary = {
        k: meta[k] for k in ("suite", "digest", "protocol", "thinking", "generation", "cap", "attempts")
    }
    summary["profiles"] = {k: {"metrics": v["metrics"]} for k, v in meta["profiles"].items()}
    yield {"summary": summary, "reasons": reasons, "messages": messages}
    yield {"reservations": entries}
    for row in rows:
        actions = [
            {
                k: c[k]
                for k in (
                    "model",
                    "action",
                    "problem",
                    "requested",
                    "usage",
                    "durationMs",
                    "accepted",
                    "applied",
                )
            }
            for c in row["choices"]
        ]
        yield {
            "id": row["id"],
            "profile": row["profile"],
            "wallMs": row["wallMs"],
            "routes": [[r["source"], r["selected"], reasons.index(r["reason"])] for r in row["routes"]],
            "choices": actions,
            "sources": row["sources"],
            "message": messages.index(row["message"]),
            "first": row["score"]["first"],
            "passed": row["score"]["passed"],
            "result": result_digest(row),
        }


def published():
    body = ARCHIVE.read_bytes()
    require(hashlib.sha256(body).hexdigest() == CHECKSUM, "Published decision records changed")
    rows = iter(map(json.loads, body.splitlines()))
    for header in rows:
        meta = header["summary"]
        attempts = next(rows)["reservations"]
        records = []
        for item in load_cases(meta["suite"]):
            for _ in meta["profiles"]:
                row = next(rows)
                row["routes"] = [
                    {
                        "cycle": n,
                        "source": src,
                        "selected": selected,
                        "reason": header["reasons"][reason],
                        "available": [],
                    }
                    for n, (src, selected, reason) in enumerate(row["routes"])
                ]
                row.update(
                    suite=meta["suite"],
                    family=item["family"],
                    stratum=item["stratum"],
                    reference=False,
                    message=header["messages"][row["message"]],
                )
                for choice in row["choices"]:
                    choice["costUsd"] = None
                row["reusedMs"] = sum(
                    c["durationMs"]
                    for o, c in zip(row["sources"], row["choices"], strict=True)
                    if o == "reuse"
                )
                row["requests"] = sum(c["requested"] for c in row["choices"])
                row["tokens"] = sum(
                    c["usage"]["input"] + c["usage"]["output"] for c in row["choices"] if c["usage"]
                )
                records.append(row)
        yield meta, records, attempts
