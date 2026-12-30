import json
from pathlib import Path

import pytest

from bench.mrm import browser, publish, source


def test_release_model_identifiers_and_feature_schema():
    engine = Path(__file__).resolve().parents[2] / "src/engine"
    batch = (engine / "targetBatch.ts").read_text()
    for filename in ["mrm-trees.json", "mrm-priority.json"]:
        data = (engine / filename).read_bytes()
        assert source.sha(data)[:12] in batch
    raw = json.loads((engine / "mrm-trees.json").read_text())
    target = json.loads((engine / "mrm-priority.json").read_text())
    assert target["features"] == raw["window"]["features"] + 5
    assert raw["report"]["model"]["features"] == raw["peak"]["features"]


def test_primary_formula_does_not_require_manual_score_and_independent_check_detects_tampering():
    p = {"rt": 1.05, "area": 105, "err": 5, "manualCorrect": False, "outcome": "hit"}
    record = {
        "predictions": {"refined": p},
        "reference": {"area": 100, "rt": 1.0, "start": 0.9, "end": 1.1, "report": 0},
    }
    publish.recount(record, "refined")
    assert publish.within(p)
    p["err"] = 1
    with pytest.raises(ValueError, match="Area mismatch"):
        publish.recount(record, "refined")
    p["err"] = 5
    p["manualCorrect"] = True
    with pytest.raises(ValueError, match="Manual decision"):
        publish.recount(record, "refined")


def test_worker_audit_detects_missing_recommendation_and_changed_bounds():
    p = {"rt": 1.05, "area": 100, "start": 0.8, "end": 1.2}
    row = {"id": "a", "predictions": {"refined": p, "advised": p, "screen": p}}
    result = {"peak": {"rt": 1.05, "integral": dict(p)}, "quality": {"recommend": True}}
    assert browser.verify(row, {"result": result})[0] == 0
    result["quality"]["recommend"] = False
    with pytest.raises(ValueError, match="Advice"):
        browser.verify(row, {"result": result})
    result["quality"]["recommend"] = True
    result["peak"]["integral"]["end"] += 0.001
    with pytest.raises(ValueError, match="Bounds"):
        browser.verify(row, {"result": result})
