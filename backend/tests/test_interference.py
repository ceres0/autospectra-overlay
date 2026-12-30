"""Small, offline format and grading checks. Never download a study for CI."""

import csv
import struct
import xml.etree.ElementTree as ET
from types import SimpleNamespace

import numpy as np
import pytest

from bench.interference import compare, corpus, diagnose, eic, evaluate, skyline
from bench.mrm.corpus import Signal


def peak(**kwargs):
    return ET.Element("transition_peak", {k: str(v) for k, v in kwargs.items()})


def test_explicit_manual_edit_and_deletion_are_distinct_from_missing_auto():
    assert corpus.manual(None) == ("unmarked", None)
    for mode in ["FALSE", "IMPORTED", "REINTEGRATED", "MATCHED"]:
        assert corpus.manual(peak(user_set=mode)) == ("notManual", None)
    assert not corpus.manual(peak(user_set="TRUE", replicate="a"))[1].positive
    assert corpus.manual(peak(user_set="TRUE", height=0))[0] == "incompleteReference"
    assert (
        corpus.manual(peak(user_set="TRUE", area=0, retention_time=0, start_time=0, end_time=1))[0]
        == "incompleteReference"
    )
    t = corpus.manual(peak(user_set="TRUE", area=15, retention_time=5, start_time=4, end_time=6))[1]
    assert t.positive and t.area == 15


def test_duplicates_and_calibration_protect_against_label_leakage():
    rec = {
        "File Name": "A",
        "Peptide Modified Sequence": "X",
        "Precursor Charge": "1",
        "Min Start Time": "4",
    }
    assert len(corpus.unique_intervals([rec, dict(rec)])) == 1
    with pytest.raises(ValueError):
        corpus.unique_intervals([rec, {**rec, "Min Start Time": "5"}])
    ch = SimpleNamespace(
        expected=None, peaks={g: peak(retention_time=t) for g, t in zip("abcd", [1, 3, 2, 90], strict=True)}
    )
    assert corpus.measured_center(ch, []) is None
    assert corpus.measured_center(ch, ["a", "b", "c"]) == 2
    ch.peaks["d"] = peak(retention_time=45)
    assert corpus.measured_center(ch, ["a", "b", "c"]) == 2


def test_assignment_requires_unique_polarity_and_expected_time():
    x = np.arange(5.0)
    ch = corpus.Channel(1, 1, 20, 4, False, 1, {})
    signal = skyline.Trace(20, 4, False, x, x, 0, 0)
    assert corpus.assign(ch, [signal], 0.1, 1)[0] is None
    assert corpus.assign(ch, [signal, signal], 0.1, 1)[0] == "ambiguousMass"
    assert corpus.assign(ch, [signal], 0.1, 8)[0] == "outsideAcquisition"
    assert corpus.assign(ch, [skyline.Trace(20, 4, True, x, x, 0, 0)], 0.1, 1)[0] == "missingMass"


def test_packed_raw_and_shared_grid_cache_and_truncation():
    t = struct.pack("<3f", 1, 2, 3)
    y = struct.pack("<3f", 3, 1, 5)
    raw = bytes([10, 14, 10, 12]) + t + bytes([26, 16, 8, 1, 18, 12]) + y
    for buf, mode in [(raw, True), (t + y, False)]:
        a, b = skyline.decode(buf, 1, 3, mode)[0]
        assert a.tolist() == [1, 2, 3] and b.tolist() == [3, 1, 5]
        with pytest.raises(ValueError):
            skyline.decode(buf[:-1], 1, 3, mode)
    assert len(skyline.decode(bytes([10, 0, 26, 2, 8, 1]), 1, 0, True)[0][0]) == 0


def test_using_published_limits_is_a_diagnostic_only():
    s = Signal(np.array([0.0, 1.0, 2.0, 3.0]), np.array([2.0, 5.0, 5.0, 2.0]), 1.0)
    edges = dict(left=0, right=3, leftY=2, rightY=2)
    assert diagnose.area(s, edges, edges) == 360
    assert diagnose.area(s, dict(left=1, right=2), edges) == 180
    assert diagnose.area(s, edges, {**edges, "leftY": 0, "rightY": 0}) == 720


def test_scoring_does_not_reward_abstaining_or_count_missing_negatives():
    label = dict(positive=True, rt=1.0, lo=0.91, hi=1.14, area=100)
    choices = [None, {"rt": 0.9, "integral": {"area": 100}}, {"rt": 1.10, "integral": {"area": 105}}]
    entries = [evaluate.grade(label, p) for p in choices]
    a = evaluate.score(entries)
    assert (a["miss"], a["wrong"], a["tp"], a["within5"]) == (1, 1, 1, 1)
    assert a["accuracy"] is None and a["joint5"] == 1 / 3
    entries.append(evaluate.grade(dict(positive=False), None))
    assert evaluate.score(entries)["accuracy"] == 0.5


def test_raw_expert_notation_and_missing_column(tmp_path):
    assert eic.expert("") is True and eic.expert("0") is None and eic.expert("1") is False
    f = tmp_path / "wrong.csv"
    with f.open("w", newline="") as stream:
        csv.writer(stream).writerow(["x", "y"])
    with pytest.raises(ValueError):
        eic.read_labels(f)
    rows = [
        dict(valid=True, linked=True, center=1, standard=None, first=None, combined=1.2, expert=v)
        for v in (True, False, None)
    ]
    a = eic.presence(rows)
    assert a["gained"] == a["lost"] == 1
    assert a["scores"]["combined"]["n"] == 2 and a["scores"]["combined"]["recall"] == 1
    assert eic.presence(rows, central=True)["scores"]["combined"]["recall"] == 0


def test_bridge_paired_inputs_have_no_reference_or_metadata():
    s = Signal(np.arange(101) / 50, 50 * np.exp(-0.5 * ((np.arange(101) - 50) / 3) ** 2), 1.0)
    entries = [
        corpus.Case("demo", j + 1, 1, 1, s, corpus.Reference(bool(j), 1, 0.8, 1.2, 100, "manual"))
        for j in range(2)
    ]
    results = compare.forecast([s, s])
    assert results[0] == results[1]
    report = compare.summarize(list(compare.rows(entries, results)))
    for key in compare.ARMS:
        assert report["scores"][key]["n"] == 2


def test_pinned_release_and_paired_aggregate_contract():
    import json

    from bench.interference import assurance

    compare.verify(assurance.LOCK, "lipid")
    report = json.loads((compare.ROOT / "docs/examples/interference.json").read_text())
    for name, card in report["reports"].items():
        for arm in card["original"].values():
            assert arm["n"] == arm["positive"] + arm["negative"]
            assert arm["n"] == arm["tp"] + arm["tn"] + arm["wrong"] + arm["miss"] + arm["spurious"]
            assert (
                arm["accuracy"] is None
                if arm["negative"] == 0
                else arm["accuracy"] == (arm["tp"] + arm["tn"]) / arm["n"]
            )
        pair = card["paired"]
        assert pair["quantifiedGained"] - pair["quantifiedLost"] == (
            card["original"][card["testedArm"]]["within5"] - card["original"]["standard"]["within5"]
        ), name
    assert "examples" not in report
    assert report["reports"]["pooled"]["n"] == sum(report["reports"][k]["n"] for k in assurance.LAST)
    assert (
        report["diagnosis"]["all"]["matched"]["automatic"]["within5"]
        == report["reports"]["hub"]["original"]["standard"]["within5"]
    )


def test_nonuniform_geometry_fails_closed_and_approval_does_not_replace_raw_output():
    from bench.interference import assurance

    s = Signal(np.array([0.0, 0.1, 0.4]), np.array([1.0, 4.0, 1.0]), 0.1)
    p = {
        "rt": 0.1,
        "apex": 1,
        "integral": {"start": 0.0, "end": 0.4, "left": 0, "right": 2, "leftY": 1, "rightY": 1, "area": 36},
    }
    assurance.physical(s, p)
    p["integral"]["area"] = 39
    with pytest.raises(ValueError, match="integral"):
        assurance.physical(s, p)
    with pytest.raises(ValueError):
        assurance.compare_values({"x": 1.0}, {"x": 2.0})


def test_whole_acquisition_resampling_keeps_missing_classification_undefined():
    entries = [
        {
            "sample": j,
            "group": "A",
            "label": {"positive": True},
            "arms": {"standard": {"status": "miss"}, "combined": {"status": "hit", "absolutePct": 4.0}},
        }
        for j in range(7)
    ]
    result = compare.cluster_ranges(entries, seed=1, draws=40)
    assert "accuracy" not in result and "agreement5" not in result and result["recall"]["low"] == 1
