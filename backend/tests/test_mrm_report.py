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


def test_public_aggregates_keep_denominators_and_exclude_signal_rows():
    from bench.mrm import suite

    evidence = json.loads(suite.REFERENCE.read_text())
    for name, run in evidence.items():
        assert len(run["rowDigest"]) == 64
        assert not set(run).intersection({"rows", "predictions", "signal", "labels", "path"})
        if name == "mrmhub":
            for group in run["groups"].values():
                for arm, first in group["manual"].items():
                    assert first["tp"] + first["miss"] + first["wrong"] == first["total"]
                    assert first["within5"] <= first["tp"]
                    assert first["total"] + group["other"][arm]["total"] == group["all"][arm]["total"]
            continue
        for arm, stats in run["all"].items():
            quantitative = stats["quant"]
            assert quantitative["total"] == run["records"]
            assert (
                quantitative["tp"] + quantitative["wrongPeak"] + quantitative["miss"]
                == quantitative["positive"]
            )
            assert quantitative["tn"] + quantitative["spurious"] == quantitative["negative"]
            assert quantitative["joint5"] == quantitative["within5"] / quantitative["positive"]
            manual = stats["manual"]
            assert manual["within5"] <= manual["areaCompared"] <= manual["tp"]
            assert manual["accuracy"] == (manual["tp"] + manual["tn"]) / manual["total"]
            assert run["manualPairs"][arm]["correct5"] == manual["within5"]
    changed = json.loads(suite.REFERENCE.read_text())
    changed["independent"]["all"]["advised"]["manual"]["tp"] -= 1
    comparison = suite.verify(changed, evidence)
    assert not comparison["independent"]["countsEqual"]
    assert comparison["supplement"]["countsEqual"]
