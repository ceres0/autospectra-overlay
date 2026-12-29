"""Differential tests against the same TypeScript entry used by the offline Worker."""

import json
import random
import subprocess

import pytest

from app.config import ROOT
from app.flow import ordered
from app.schemas import AnalysisInput
from app.tools import Batch, fresh

BRIDGE = """
import { runAnalysis } from './src/engine/analysis.ts'
import {readFileSync} from 'node:fs'
const input=JSON.parse(readFileSync(0,'utf8'))
console.log(JSON.stringify(input.map(x=>runAnalysis({...x,curves:x.curves.map((c,i)=>({...c,id:String(i)}))}))))
"""


def samples():
    rng = random.Random(117)
    out = []
    for i in range(96):
        curves = []
        for j in range(i % 4 + 1):
            n = rng.randint(6, 100)
            x = round(rng.uniform(-0.5, 0.5), 3)
            points = []
            for _ in range(n):
                x += rng.choice([0.1, 0.2, 0.5, 0.8])
                points.append([x, rng.choice([-1, 0, 0, 1, 1, 2, 7, 9])])
            curves.append(dict(data=points, xOffset=rng.choice([0, 0.1, -0.15]), locked=(i + j) % 7 == 0))
        plan = {
            "skill": ["inspect", "detect", "integrate", "report"][i % 4],
            "align": len(curves) > 1 and (i // 4) % 2 == 0,
            "scope": "viewport" if (i // 8) % 2 else "full",
            "minProminencePct": rng.choice([0, 5, 15, 80, 100]),
            "minDistance": rng.choice([0, 0.2, 0.5, 2]),
        }
        out.append(dict(plan=plan, viewport=[0.3, 4.2], curves=curves))
    return out


def test_ts_python_numerical_agreement():
    cases = samples()
    js = json.loads(
        subprocess.run(
            ["node", "--input-type=module", "-e", BRIDGE],
            input=json.dumps(cases),
            text=True,
            capture_output=True,
            check=True,
            timeout=30,
            cwd=ROOT,
        ).stdout
    )
    for case, expected in zip(cases, js, strict=True):
        data = AnalysisInput.model_validate(case)
        batch = Batch(data, data.plan, fresh(data), [], {}, lambda: None)
        for name in ordered(data.plan, "maximum"):
            batch.run(name)
        actual = batch.result.model_dump(exclude_none=True)
        assert actual.get("summary") == expected.get("summary")
        assert actual["trace"] == expected["trace"]
        for row, ref in zip(actual["rows"], expected["rows"], strict=True):
            assert bool(row.get("error")) == bool(ref.get("error"))
            for key in ["pointCount", "xOffset", "alignment", "failedAt"]:
                assert row.get(key) == ref.get(key)
            assert row.get("totalArea", 0) == pytest.approx(ref.get("totalArea", 0), abs=1e-9, rel=1e-9)
            for peak, base in zip(row["peaks"], ref["peaks"], strict=True):
                assert peak == pytest.approx(base, abs=1e-9, rel=1e-9)
