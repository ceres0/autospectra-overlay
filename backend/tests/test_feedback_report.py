import json
from pathlib import Path

import pytest

from app.config import Settings
from bench.feedback import benchmark
from bench.feedback_report import report, verify_run


def test_replay_report_checks_references_and_has_no_external_resources(tmp_path: Path):
    folder = tmp_path / "raw"
    benchmark("feedback", "v3", cfg=Settings(), cap=1, out=folder)
    out = tmp_path / "results"
    groups = report([folder], out)
    assert groups["feedback"][0]["summary"]["passed"]["n"] == 16
    html = (out / "index.html").read_text()
    assert "V3 确定性" in html and "<script" not in html and "https://" not in html
    assert len((out / "tasks.csv").read_text().splitlines()) == 17
    source = folder / "rows.ndjson"
    rows = [json.loads(s) for s in source.read_text().splitlines()]
    rows[0]["snapshots"][-1]["measurement"]["rows"][0]["totalArea"] = 12345
    source.write_text("\n".join(json.dumps(r) for r in rows))
    with pytest.raises(ValueError, match="Replay mismatch"):
        verify_run(folder)


def test_dry_run_and_fixture_not_labeled_live(tmp_path):
    folder = tmp_path / "dry"
    benchmark("feedback", "cloud-step", cfg=Settings(), cap=89, out=folder, dry=True)
    with pytest.raises(ValueError, match="Preflight"):
        verify_run(folder)
    (folder / "summary.json").write_text(
        json.dumps({"source": "simulation", "suite": "feedback", "profile": "cloud"})
    )
    with pytest.raises(ValueError, match="simulated"):
        verify_run(folder)
