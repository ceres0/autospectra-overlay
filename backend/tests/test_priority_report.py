"""No provider needed. Work from the frozen samples and their recorded action enums."""

import csv
from collections import Counter

import httpx
import pytest

from app.config import Settings
from bench import priorities
from bench.priority_capture import ARCHIVE, encode, published
from bench.priority_report import (
    build,
    fallback,
    html,
    lines,
    pair_effect,
    verify_batch,
    write_csv,
)


def test_references_and_expression_families_are_stable():
    seen = set()
    for suite in priorities.COHORTS:
        rows = priorities.load_cases(suite)
        counts = Counter(r["family"] for r in rows)
        assert all(n == 2 for n in counts.values()) and not seen.intersection(counts)
        seen.update(counts)
        if suite != "discovery":  # Covered independently in test_preferences.
            priorities.script_reference(rows)
    assert len(seen) == 44


def test_first_recorded_trials_replay_without_network_or_env(monkeypatch, tmp_path):
    def forbidden(*args, **kwargs):
        pytest.fail("Offline inspection cannot call a provider or read its environment")

    monkeypatch.setattr(httpx.Client, "send", forbidden)
    monkeypatch.setattr(Settings, "from_env", forbidden)
    monkeypatch.setattr(priorities, "choose", forbidden)
    data = build(None, original=True)
    assert data["replayed"] == 88 * 6
    assert data["firstCorrections"] == 3
    assert data["providers"]["cloud"] == dict(
        model="qwen3.8-flash", requests=93, input=53912, output=2522, unmetered=0
    )
    assert data["providers"]["ollama"]["requests"] == 93
    for group, results in data["summary"].items():
        assert [
            results[k]["metrics"]["strict"]["n"]
            for k in ("fixed", "rules", "fallback", "local", "cloud", "hybrid-local", "hybrid-cloud")
        ] == {
            "discovery": [14, 20, 21, 10, 21, 22, 24],
            "transfer": [18, 22, 27, 17, 28, 28, 31],
            "audit": [9, 12, 14, 10, 15, 14, 15],
            "shift": [5, 10, 13, 8, 8, 14, 12],
        }[group]
        for result in results.values():
            assert result["metrics"]["unsafe"]["n"] == 0
            assert result["metrics"]["protected"]["rate"] == 1
    transfer = data["summary"]["transfer"]["hybrid-cloud"]
    assert transfer["metrics"]["falseSuccess"] == dict(n=0, total=31, rate=0.0)
    assert transfer["metrics"]["resolved"]["n"] == 1
    assert transfer["metrics"]["wrongAdmitted"]["n"] == 1
    shift = data["summary"]["shift"]["hybrid-cloud"]["metrics"]
    assert shift["wrongAdmitted"]["n"] == 4 and shift["actions"]["n"] == 2
    assert shift["resolved"]["rate"] is None
    assert transfer["vs"]["fallback"]["won"] == [16, 19, 21, 30]
    assert transfer["vs"]["fallback"]["signP"] == 0.125
    assert data["summary"]["shift"]["hybrid-cloud"]["vs"]["fallback"]["lost"] == [3]
    assert data["summary"]["shift"]["cloud"]["metrics"]["blocked"] == 1
    assert data["summary"]["audit"]["hybrid-cloud"]["metrics"]["modelCases"]["n"] == 3
    page = html(data)
    assert "/*DATA*/" not in page and "default-src 'none'" in page
    assert "https://" not in page and "decisionId" not in page
    write_csv(data, tmp_path)
    with (tmp_path / "tasks.csv").open(encoding="utf-8-sig") as f:
        assert len(list(csv.DictReader(f))) == 528


def test_archive_only_contains_synthetic_case_numbers_and_decisions():
    raw = ARCHIVE.read_text()
    assert not any(
        word in raw
        for word in (
            '"curves"',
            '"snapshots"',
            '"feedback"',
            '"preview"',
            "decisionId",
            "sessionId",
            "://",
            "Bearer ",
        )
    )
    assert len(list(published())) == 9


def test_frozen_replay_rejects_simulations_tampering_and_reuse_without_a_call():
    def first_cloud():
        return next(t for t in published() if "cloud" in t[0]["profiles"])

    meta, rows, entries = first_cloud()
    with pytest.raises(ValueError, match="Live runs only"):
        verify_batch({**meta, "generation": "simulation"}, rows, entries, compact=True)
    with pytest.raises(ValueError, match="Incomplete journal"):
        verify_batch(meta, rows, entries[:-1], compact=True)
    entries[0]["digest"] = "wrong"
    with pytest.raises(ValueError, match="request digest"):
        verify_batch(meta, rows, entries, compact=True)
    meta, rows, entries = first_cloud()
    next(r for r in rows if r["sources"])["sources"][0] = "reuse"
    with pytest.raises(ValueError, match="ungrounded reuse"):
        verify_batch(meta, rows, entries, compact=True)
    meta, rows, entries = first_cloud()
    rows[0]["result"] = "wrong"
    with pytest.raises(ValueError, match="Changed published measurement"):
        verify_batch(meta, rows, entries, compact=True)


def test_new_measurements_are_regression_and_cannot_overwrite_first_trials(tmp_path):
    folder = tmp_path / "regression"
    meta = priorities.run("audit", ["fixed", "rules"], folder, config=Settings(), cap=1)
    assert not meta["attempts"]
    data = build([folder])
    assert data["stage"] == "regression" and data["replayed"] == 32
    assert data["providers"] == {}
    contents = lines(folder / "cases.ndjson")
    # Exporting only fixed local decisions must not create synthetic model calls.
    encoded = list(encode(meta, contents, []))
    assert all(not r["choices"] for r in encoded[2:])
    assert encoded[1] == {"reservations": []}
    with pytest.raises(ValueError, match="Choose published"):
        build([folder], original=True)
    contents[0]["snapshots"][0]["measurement"]["rows"][0]["totalArea"] = -10
    with pytest.raises(ValueError, match="Numerical replay"):
        verify_batch(meta, contents, [])


def test_sensitivity_does_not_use_correctness_or_mix_different_histories():
    baseline = [{"id": 1, "routes": [{"source": "unresolved"}]}, {"id": 2, "routes": [{"source": "rules"}]}]
    fixed = [{"id": 1}, {"id": 2}]
    assert fallback(baseline, fixed) == [fixed[0], baseline[1]]
    baseline[1]["routes"].append({"source": "unresolved"})
    with pytest.raises(ValueError, match="prior decision"):
        fallback(baseline, fixed)

    def example(flags):
        return [{"id": i, "family": i // 2, "score": {"passed": passed}} for i, passed in enumerate(flags)]

    result = pair_effect(example([False, True, False, False]), example([True, False, True, True]))
    assert result["familyWin"] == 1 and result["ties"] == 1 and result["net"] == 2


def test_tuned_examples_are_local_regressions_not_new_model_scores(tmp_path):
    def forbidden(*_):
        pytest.fail("Covered grammar should not request another model decision")

    for suite in ("discovery", "transfer"):
        for item in priorities.load_cases(suite):
            row = priorities.execute(item, "hybrid-cloud", tmp_path, forbidden)
            assert not row["choices"] and row["requests"] == 0
            assert priorities.grade(item, row)["passed"]
