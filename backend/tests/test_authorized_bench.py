import csv
import json
from collections import Counter

import httpx
import pytest

from app.config import Settings
from bench import authorized, make_authorized, make_interactions
from bench.authorized_api import inspect
from bench.authorized_capture import CAPTURE, collect, compact, records, verify_batch
from bench.authorized_cases import HASHES, load, preflight
from bench.authorized_report import export


def test_manifest_is_reproducible_and_final_signals_match_independent_supports():
    required = Counter()
    for suite in HASHES:
        generate = make_interactions if suite in make_interactions.STUDIES else make_authorized
        cases = load(suite)
        assert json.loads(generate.freeze(suite)) == cases
        required.update(len(item["oracle"]["required"]) for item in cases)
        preflight(suite)
    assert sum(required.values()) == 144 and required[0] == 36 and required[2] + required[3] == 108


def test_replayed_historical_scores_and_receipts_are_verified_without_network(monkeypatch, tmp_path):
    def block(*args, **kwargs):
        pytest.fail("Offline playback attempted a model, HTTP or credential lookup")

    monkeypatch.setattr(authorized, "choose", block)
    monkeypatch.setattr(Settings, "from_env", block)
    monkeypatch.setattr(httpx.Client, "send", block)
    data = collect(records(), published=True)
    assert data["count"] == 2032
    assert data["providers"] == {
        "cloud": dict(model="qwen3.8-flash", requests=69, input=42509, output=1920, unmetered=0),
        "ollama": dict(model="qwen2.5:1.5b", requests=77, input=26603, output=896, unmetered=0),
    }
    for groups in data["summary"].values():
        for label, result in groups.items():
            m = result["metrics"]
            assert m["violations"]["n"] == 0 and m["falseSuccess"]["n"] == 0
            if label.endswith("/manual"):
                assert m["parameterPrompts"] == m["complete"]["total"] and m["complete"]["n"] == 0
            else:
                assert m["controls"]["rate"] == 1 and not m["parameterPrompts"]
        for profile in ("rules", "local", "cloud"):
            optimized = groups["aware/" + profile]["metrics"]
            assert optimized["handsFree"]["rate"] == optimized["returnedNumbers"]["rate"] == 1
            assert optimized["uiAttention"]["n"] == optimized["requests"] == 0
    assert data["summary"]["audit"]["selective/rules"]["stage"] == "candidate"
    assert data["summary"]["audit"]["aware/rules"]["stage"] == "repeat"
    assert data["summary"]["mirror"]["aware/rules"]["stage"] == "candidate"
    assert data["summary"]["mirror"]["selective/cloud"]["metrics"]["complete"]["n"] == 15
    assert data["summary"]["mirror"]["selective/cloud"]["metrics"]["handsFree"]["n"] == 0
    local = data["summary"]["mirror"]["selective/local"]["metrics"]
    assert local["emitted"]["n"] == 13 and local["returnedNumbers"]["n"] == 12
    assert local["incorrectSuccess"]["n"] == 1
    out = tmp_path / "export"
    export(data, out)
    assert not any(
        secret in (out / "index.html").read_text()
        for secret in ("https://", "http://", "/*RECORDS*/", "decisionId", "requestId", "sessionId")
    )
    with (out / "tasks.csv").open(encoding="utf-8-sig") as f:
        assert len(list(csv.DictReader(f))) == 2032
    with pytest.raises(FileExistsError):
        export(data, out)


def test_slim_capture_excludes_curves_and_user_data():
    raw = CAPTURE.read_text()
    for key in (
        '"analysis"',
        '"measurements"',
        '"requestId"',
        '"taskId"',
        '"sessionId"',
        '"feedback"',
        '"brief"',
        '"decisionId"',
        '"snapshots"',
        '"data"',
        '"preview"',
        '"grant"',
        "://",
    ):
        assert key not in raw
    assert len(list(records())) == 12


def test_fail_closed_on_record_loss_tampering_or_forged_origin():
    header, entries = next(records())
    with pytest.raises(ValueError, match="Incomplete run"):
        verify_batch(header, entries[1:])
    with pytest.raises(ValueError, match="Unexpected generation"):
        verify_batch({**header, "source": "simulation"}, entries)
    entries[0]["verify"] = "changed"
    with pytest.raises(ValueError, match="Trace changed"):
        verify_batch(header, entries)
    header, entries = next(records())
    first = next(e for e in entries if e["calls"])["calls"][0]
    first["receipt"]["digest"] = "changed"
    with pytest.raises(ValueError, match="Request digest"):
        verify_batch(header, entries)
    header, entries = next(records())
    first = next(e for e in entries if e["calls"])["calls"][0]
    first["receipt"]["origin"] = "reuse"
    with pytest.raises(ValueError, match="Reuse without"):
        verify_batch(header, entries)


def test_explicit_cloud_grant_and_offline_exclusion(tmp_path):
    config = Settings()
    for options in [{}, {"allow_cloud": True}, {"allow_cloud": True, "offline_only": True}]:
        with pytest.raises(ValueError):
            authorized.run("mirror", ["aware"], ["cloud"], tmp_path / "no", config=config, **options)
    assert not (tmp_path / "no").exists()
    with pytest.raises(ValueError, match="No call"):
        authorized.run(
            "interaction", ["selective"], ["cloud"], tmp_path / "blocked", config=config, offline_only=True
        )
    assert not (tmp_path / "blocked" / "attempts.ndjson").read_text()
    with pytest.raises(ValueError):
        load("user-file")


def test_fresh_runs_are_separate_and_not_counted_twice(tmp_path):
    target = tmp_path / "new"
    authorized.run("interaction", ["aware"], ["rules"], target, config=Settings(), offline_only=True)
    header, rows = compact(target)
    result = collect([(header, rows)])
    assert result["summary"]["interaction"]["aware/rules"]["stage"] == "repeat"
    with pytest.raises(ValueError, match="repeated"):
        collect([(header, rows), (header, rows)])
    with pytest.raises(FileExistsError):
        authorized.run("interaction", ["aware"], ["rules"], target, config=Settings())


def test_all_frozen_inputs_through_http_jobs_and_sse():
    data = inspect()
    assert len(data["records"]) == 144
    assert data["completed"] == 108 and data["controlledStops"] == 36
