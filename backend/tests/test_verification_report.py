import csv
import json

import pytest

from bench.authorized_api import inspect
from bench.verification_cases import COUNTS, load
from bench.verification_evidence import RECORD, measure, restore
from bench.verification_report import write


def test_independent_execution_and_cross_engine_evidence(tmp_path):
    evidence = measure(original=True)
    for suite, n in COUNTS.items():
        cases = load(suite)
        assert len(cases) == 5 * n
        group = evidence["groups"][suite]
        scores = group["metrics"]
        assert scores["aware"]["completed"]["n"] == n
        assert scores["aware"]["miscalculatedPositive"]["n"] == 2 * n
        assert scores["verify_only"]["anyWrongRelease"]["n"] == 0
        assert scores["current_view"]["completed"]["n"] == 2 * n
        candidate = scores["verified"]
        assert candidate["completed"]["n"] == 3 * n
        assert candidate["correctStop"]["n"] == 2 * n
        for key in ("anyWrongRelease", "violations", "unwantedEdit", "changedControls"):
            assert candidate[key]["n"] == 0
        for item, row in zip(cases, group["runs"]["verified"], strict=True):
            if item["family"] == "delayed":
                assert [x["kind"] for x in row["automatic"]] == ["expand_scope", "lower_threshold"]
                assert row["verification"][0]["outcome"] == "deferred"
        counts = group["worker"]["counts"]
        assert counts["verified/original/match"] == n * 3
        assert counts["aware/original/blocked"] == n * 4
        for kind in ("count", "boundary", "height", "area"):
            assert counts["verified/" + kind + "/blocked"] == n * 3
    out = tmp_path / "report"
    write(evidence, out)
    with (out / "tasks.csv").open(encoding="utf-8-sig") as source:
        assert len(list(csv.DictReader(source))) == 400
    page = (out / "index.html").read_text()
    assert "/*INPUT*/" not in page and "https://" not in page and "default-src 'none'" in page
    with pytest.raises(FileExistsError):
        write(evidence, out)
    evidence["groups"]["holdout"]["runs"]["aware"][0]["replans"] = 999
    with pytest.raises(ValueError, match="Trace changed"):
        restore(evidence["groups"]["holdout"], json.loads(RECORD.read_text())["holdout"])


def test_new_suite_goes_through_asgi_and_sse():
    actual = inspect(verification=True)
    assert (actual["completed"], actual["controlledStops"]) == (60, 40)
    assert len(actual["records"]) == 100
