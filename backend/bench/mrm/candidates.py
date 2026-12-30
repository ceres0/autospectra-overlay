"""Ask the browser's numerical module for signal-only features, offline."""

import json
import os
import subprocess

from .baseline import ROOT

EXTRACT = """
import {candidates} from './src/engine/targeted.ts'
import {readFileSync} from 'node:fs'
const rows=JSON.parse(readFileSync(0,'utf-8'));
const results=rows.map(([x,y,center])=>candidates(x.map((v,i)=>[v,y[i]]),center));
process.stdout.write(JSON.stringify(results))
"""


def bridge(signals, js=EXTRACT):
    results = []
    for i in range(0, len(signals), 150):
        raw = [[c.x.tolist(), c.y.tolist(), c.center] for c in signals[i : i + 150]]
        run = subprocess.run(
            ["node", "--input-type=module", "-e", js],
            cwd=ROOT,
            input=json.dumps(raw, allow_nan=False),
            capture_output=True,
            timeout=120,
            text=True,
            env={"PATH": os.environ["PATH"]},
        )
        if run.returncode:
            raise RuntimeError(run.stderr[:420])
        results.extend(json.loads(run.stdout))
    return results
