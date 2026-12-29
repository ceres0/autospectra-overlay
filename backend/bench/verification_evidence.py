"""Recheck frozen graph traces, then verify the worker implementation via local Node."""

from __future__ import annotations

import json
import subprocess
from collections import Counter
from pathlib import Path

from app.config import ROOT

from .authorized_capture import sha
from .authorized_cases import check
from .verification_cases import COUNTS, DIGESTS, load
from .verify_results import POLICIES, summarize, trial

RECORD = Path(__file__).parent / "fixtures" / "verification_receipts.json"
FINGERPRINT = "9c61229bc50a50ffc825811fd5b1dbbf549079836befcbe4fec812c9b9084b01"


def receipt(row):
    return [row["durationMs"], row["checkMs"], sha(row)]


def freeze(batches):
    return {
        k: {name: [receipt(row) for row in batch["runs"][name]] for name in POLICIES}
        for k, batch in batches.items()
    }


def restore(batch, archive):
    suite = batch["suite"]
    check(batch["hash"] == DIGESTS[suite] and set(archive) == set(POLICIES), "Protocol drift")
    for policy, rows in batch["runs"].items():
        for row, signature in zip(rows, archive[policy], strict=True):
            elapsed, work, saved = signature
            check(0 <= work <= elapsed, "Invalid task timing")
            row.update(durationMs=elapsed, checkMs=work)
            check(sha(row) == saved, f"Trace changed for {suite}/{policy}/{row['id']}")
        batch["metrics"][policy] = summarize(rows)


# Use exactly the module imported by the Vite worker, no separate scoring algorithm.
BRIDGE = """
import { reproduce } from './src/engine/verifyMeasurement.ts';
import { readFileSync } from 'node:fs';
const rows = JSON.parse(readFileSync(0,'utf8'));
const verdicts = rows.map(({input, snapshot, mutation}) => {
  input.curves.forEach((c,i)=>{ c.id=String(i) });
  const measured=snapshot.measurement;
  measured.serviceStrategy=snapshot.strategy;
  measured.rows.forEach((r,i)=>{r.id=String(i)});
  const row=measured.rows.find(r=>r.peaks.length);
  if (mutation==='area') {
    row.peaks[0].area+=1;
    row.totalArea+=1;
    for(const p of row.peaks)p.areaPct=100*p.area/row.totalArea;
  }
  if (mutation==='boundary') row.peaks[0].left++;
  if (mutation==='height') row.peaks[0].height+=1;
  if (mutation==='count') row.pointCount--;
  return reproduce({input,plan:snapshot.plan,measured});
});
process.stdout.write(JSON.stringify(verdicts));
"""


def recheck(inputs):
    # No network or credentials passed to this child. Inputs are frozen synthetic samples.
    import os

    result = subprocess.run(
        ["node", "--input-type=module", "-e", BRIDGE],
        cwd=ROOT,
        input=json.dumps(inputs),
        capture_output=True,
        timeout=90,
        text=True,
        check=True,
        env={"PATH": os.environ["PATH"]},
    )
    return json.loads(result.stdout)


def differential(batch):
    cases = load(batch["suite"])
    frontier = []
    keys = []
    for policy in ("aware", "verified"):
        for case, run in zip(cases, batch["runs"][policy], strict=True):
            if run["status"] != "succeeded":
                continue
            for mutation in (
                [None, "area", "boundary", "height", "count"] if policy == "verified" else [None]
            ):
                keys.append((case["id"], policy, mutation))
                frontier.append(
                    dict(input=case["analysis"], snapshot=run["snapshots"][-1], mutation=mutation)
                )
    rows = []
    for key, result in zip(keys, recheck(frontier), strict=True):
        identifier, policy, mutation = key
        rows.append({"id": identifier, "policy": policy, "mutation": mutation, "result": result})
    return {
        "rows": rows,
        "counts": dict(
            Counter(
                f"{r['policy']}/{r['mutation'] or 'original'}/"
                + ("match" if r["result"]["ok"] else "blocked")
                for r in rows
            )
        ),
    }


def measure(*, original=False):
    archive = json.loads(RECORD.read_text()) if original else None
    if original:
        check(sha(archive) == FINGERPRINT and set(archive) == set(COUNTS), "Published receipts changed")
    bundles = {}
    for suite in COUNTS:
        batch = trial(suite)
        if archive:
            restore(batch, archive[suite])
        batch["worker"] = differential(batch)
        print(suite, batch["worker"]["counts"], flush=True)
        bundles[suite] = batch
    return {"published": original, "groups": bundles}
