"""The shipped TypeScript detector and its unmodified valley-to-valley integral."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
JS = """
import {detectPeaks,integratePeaks} from './src/engine/peaks.ts';
import {defaultPlan} from './src/types/analysis.ts';
import {readFileSync} from 'node:fs';
if (defaultPlan.minProminencePct!==5 || defaultPlan.minDistance!==0) throw Error("Changed default plan");
const signals=JSON.parse(readFileSync(0,'utf8'));
const out=signals.map(([x,y])=>{
  const data=x.map((t,i)=>[t,y[i]]);
  return integratePeaks(data,detectPeaks(data,defaultPlan)).map(
    p=>[x[p.apex],p.area*60,p.prominence,x[p.left],x[p.right]]
  );
});
process.stdout.write(JSON.stringify(out));
"""


def full(signals):
    results = []
    for k in range(0, len(signals), 256):
        raw = [[r.x.tolist(), r.y.tolist()] for r in signals[k : k + 256]]
        reply = subprocess.run(
            ["node", "--input-type=module", "-e", JS],
            input=json.dumps(raw, allow_nan=False),
            cwd=ROOT,
            env={"PATH": os.environ["PATH"]},
            text=True,
            capture_output=True,
            timeout=120,
            check=True,
        )
        results.extend(json.loads(reply.stdout))
    return results


def pick(peaks, signal, radius=0.5):
    """One additional targeted projection, independent of ground truth."""
    return max((p for p in peaks if abs(p[0] - signal.center) <= radius), key=lambda p: p[2], default=None)
