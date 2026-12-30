"""Offline negative controls for weak-peak specificity. Never fetch archives in CI."""

from types import SimpleNamespace
from xml.etree.ElementTree import Element

import numpy as np
import pytest

from bench.interference import corpus, last, skyline
from bench.mrm.corpus import Signal
from bench.specificity import cache, cohort, metrics, reference, run


def trial(i, area, *, channel=1, scale=1):
    x = np.array([0.0, 1.0, 2.0, 3.0, 4.0])
    y = np.array([0.0, 0.0, scale, 0.0, 0.0])
    ref = (
        corpus.Reference(bool(area), 2, 1, 3, area, "manual")
        if area
        else corpus.Reference(False, None, None, None, None, "manual")
    )
    return corpus.Case("fixture", i, 1, channel, Signal(x, y, 2), ref)


def test_calibration_is_fixed_and_ignores_test_row():
    names = list("abcdefghijk")
    refs = cohort.calibration(names)
    assert refs == list("acfik")
    with pytest.raises(ValueError):
        cohort.calibration(names[:5])
    peaks = {
        name: Element("transition_peak", retention_time=str(1 if name in refs else 100)) for name in names
    }
    a = corpus.Channel(1, 1, 1, 2, False, None, peaks)
    b = corpus.Channel(1, 2, 1, 2, False, None, {})
    x, y = last.calibrated([a, b], refs)
    assert x.expected == y.expected == 1
    assert a.expected is None and b.expected is None


def test_strata_are_channel_matched_and_do_not_depend_on_response():
    cases = [trial(i, a) for i, a in enumerate([4, 2, 3, 1, None, None], 1)]
    cases.append(trial(3, None, channel=2))
    tags = cohort.strata(cases)
    assert sum(v["balanced"] for v in tags.values()) == 4
    assert not tags[cases[-1].identity]["balanced"]
    assert [k for k, v in tags.items() if v["stableWeak"]] == [cases[3].identity]
    changed = [trial(c.sample, c.label.area, channel=c.transition, scale=1e-8) for c in reversed(cases)]
    assert cohort.strata(changed) == tags
    with pytest.raises(ValueError):
        cohort.strata([cases[0], cases[0]])
    assert cohort.strata([trial(1, None, scale=0)])[cases[0].identity]["flat"]


def test_unique_track_is_not_inferred_from_intensity():
    c = SimpleNamespace(parent=2, product=3, negative=False, expected=2)
    x = np.arange(6)
    one = skyline.Trace(2, 3, False, x, x, 1, 1)
    another = skyline.Trace(2, 3, False, x, x, 2, 1)
    far = skyline.Trace(2.001, 3, False, x, x, 1, 2)
    err, got = cohort.locate(c, [one, far], [2, 2.001], 0.01)
    assert not err and got is one
    assert cohort.locate(c, [one, another], [2, 2], 0.01)[0] == "ambiguousMass"
    assert cohort.locate(c, [far], [2.001], 0.0001)[0] == "missingMass"
    c.expected = 7
    assert cohort.locate(c, [one], [2], 0.01)[0] == "outsideAcquisition"
    c.expected = None
    assert cohort.locate(c, [one], [2], 0.01)[0] == "noIndependentTime"


def predicted(decision, conflict=False):
    w = dict(left=1, right=3, start=1.0, end=3.0, leftY=0.0, rightY=0.0, area=60.0)
    peak = dict(apex=2, rt=2.0, integral=w)
    return {
        "peak": peak,
        "action": "unchanged",
        "check": {"decision": decision},
        "peers": {"conflict": conflict},
    }


def test_deferred_reviews_count_as_reports_and_missed_weak_peaks_are_not_hidden():
    cases = [trial(i, a) for i, a in enumerate([60.0, None, None, 10.0], 1)]
    predictions = [
        predicted("review"),
        predicted("review"),
        predicted("suppress"),
        predicted("retain", True),
    ]
    rows = list(run.score(cases, cohort.strata(cases), predictions))
    e = metrics.paired(rows)
    f = metrics.paired(rows, "F")
    assert e["before"]["spurious"] == 2 and e["after"]["spurious"] == 1
    assert e["criteria"]["withWeak"] and e["after"]["recall"] == 1
    assert e["after"]["agreement5"] == e["after"]["joint5"] == 0.5
    assert e["reviewStatus"] == {"hit": 1, "spurious": 1}
    assert f["after"]["agreement5"] == 1 and f["after"]["joint5"] == 0.5
    assert f["after"]["weakRecall"] == 0 and f["moves"]["lost"] == 1
    assert not f["criteria"]["primary"]
    assert f["intervals"] == metrics.intervals(list(reversed(rows)), "F")
    assert f["intervals"]["recall"]["valid"] < 2000
    assert metrics.paired([])["after"]["fpr"] is None
    assert not metrics.paired([])["criteria"]["primary"]


def test_cluster_draws_do_not_split_one_run_into_independent_channels():
    cases = [trial(1, None, channel=1), trial(1, None, channel=2), trial(2, 60.0)]
    rows = list(
        run.score(
            cases, cohort.strata(cases), [predicted("suppress"), predicted("retain"), predicted("review")]
        )
    )
    assert metrics.intervals(rows, "E")["fpr"]["bounds"] == [-0.5, -0.5]
    rows[0]["arms"]["D"] = {"status": "wrong"}
    with pytest.raises(ValueError, match="denominators"):
        metrics.paired(rows)


def test_references_and_ids_do_not_enter_measurement(monkeypatch):
    cases = [trial(1, 60.0), trial(2, None)]
    batches = []

    def measured(args, **kwargs):
        batches.append(kwargs["input"])
        return SimpleNamespace(returncode=0, stdout="[{},{}]")

    monkeypatch.setattr(run.subprocess, "run", measured)
    run.forecast([c.signal for c in cases])
    assert len(batches) == 1 and "fixture" not in batches[0]
    import json

    a, b = json.loads(batches[0])
    assert len(a) == 3 and a == b


def test_lock_covers_detector_and_scoring():
    run.verify()
    reference.verify()
    files = run.hashes()
    assert "src/engine/companionPeaks.ts" in files
    assert "src/engine/specificity.ts" in files
    assert "backend/bench/specificity/metrics.py" in files
    assert "backend/bench/specificity/cohort.py" in files
    assert "backend/bench/specificity/peers.py" in files
    assert "backend/bench/specificity/cache.py" in files


def test_option_preserves_full_path_subsample_and_index():
    doc = Element("document")
    key = "panel.wiff|channel|2"
    name = key + "?centroid_ms2=true"
    rep = Element("replicate", name="x")
    rep.append(Element("sample_file", file_path=key))
    doc.append(rep)
    assert cache.link_option(doc, {name: 123}) == {"x": 123}
    for alternative in [
        key,
        name.replace("|2", "|3"),
        name.replace("true", "false"),
        name.replace("panel", "other"),
    ]:
        with pytest.raises(ValueError):
            cache.link_option(doc, {alternative: 456})
    with pytest.raises(ValueError):
        cache.link_option(doc, {name: 123, key: 456})
    extra = Element("replicate", name="y")
    extra.append(Element("sample_file", file_path=key))
    doc.append(extra)
    with pytest.raises(ValueError):
        cache.link_option(doc, {name: 123})


def test_reference_projection_keeps_old_decisions_and_scores():
    cases = [trial(1, None), trial(2, 60.0)]
    rows = list(run.score(cases, cohort.strata(cases), [predicted("review"), predicted("retain")]))
    before = repr(rows)
    predictions = [{"decision": "like-removed"}, {"decision": "insufficient"}]
    result = list(reference.combine(rows, predictions))
    assert repr(rows) == before
    assert result[0]["arms"]["D"]["status"] == "spurious"
    assert result[0]["arms"]["G"]["status"] == "rejected"
    assert result[1]["arms"]["D"] == result[1]["arms"]["G"]
    assert result[0]["peak"] == rows[0]["peak"]
