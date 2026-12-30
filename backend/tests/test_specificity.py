"""Offline negative controls for weak-peak specificity. Never fetch archives in CI."""

import struct
from types import SimpleNamespace
from xml.etree.ElementTree import Element, SubElement

import httpx
import numpy as np
import pytest

from bench.interference import corpus, last, skyline
from bench.mrm.corpus import Signal
from bench.specificity import cache, cohort, downloads, metrics, mixed, reference, review, run, sampling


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


def test_import_time_removal_preserves_signal_blocks_and_all_variable_strings():
    prefix = b"prior-signal-bytes"
    tag = b"simon1"
    header = bytearray(68)
    struct.pack_into("<i", header, 8, len(tag))
    struct.pack_into("<i", header, 20, 2)
    struct.pack_into("<iiq", header, 52, 1, 3, 789)
    original = bytes(header) + tag + b"abcdef"
    fields = [0] * len(skyline.FOOTER.unpack(bytes(skyline.FOOTER.size)))
    fields[11], fields[1], fields[2], fields[3] = 15, 24, 72, 68
    fields[-2], fields[-1] = 2, len(prefix)
    wire = prefix + 2 * original + skyline.FOOTER.pack(*fields)
    decoded = mixed.file_records(wire)
    assert decoded[: -skyline.FOOTER.size] == prefix + 2 * (original[:60] + original[68:])
    mapped = skyline.FOOTER.unpack_from(decoded, -skyline.FOOTER.size)
    assert mapped[3] == 60 and mapped[11] == 14
    with pytest.raises(ValueError):
        mixed.file_records(wire[: len(prefix)] + wire[len(prefix) + 1 :])


def test_foreign_keys_of_mixed_targets_and_duplicate_injections():
    doc = Element("root")
    for tag in ("peptide", "molecule"):
        target = SubElement(doc, tag)
        parent = SubElement(target, "precursor", charge="2")
        child = SubElement(parent, "transition")
        SubElement(child, "precursor_mz").text = "1"
        SubElement(child, "product_mz").text = "2"
    assert [(ch.number, ch.index) for ch in mixed.channels(doc)] == [(1, 1), (2, 1)]
    sample = SubElement(doc, "measured_results")
    for i, key in enumerate("abac"):
        rep = SubElement(sample, "replicate", name=str(i))
        SubElement(rep, "sample_file", file_path=key)
    records = {k: k for k in "abc"}
    with pytest.raises(ValueError):
        mixed.unique_replicates(doc, records, [])
    kept = mixed.unique_replicates(doc, records, [1, 3])
    assert kept == {"1": "b", "3": "c"}
    assert len(doc.findall(".//replicate")) == 2


def test_rebalance_keeps_population_and_does_not_invent_improvements():
    cases = [trial(i, a) for i, a in enumerate((60.0, 65.0, 70.0, None, None), 1)]
    rows = list(run.score(cases, cohort.strata(cases), [predicted("review") for _ in cases]))
    same = sampling.sensitivity(rows, "E", draws=20)
    assert same["pairs"] == 2
    assert same["noLossImproved"] == 0
    for row in rows:
        if not row["label"]["positive"]:
            row["arms"]["E"] = {"status": "rejected"}
    improved = sampling.sensitivity(rows, "E", draws=20)
    assert improved["avoided"]["mean"] == 2 and improved["noLossImproved"] == 1
    assert improved == sampling.sensitivity(list(reversed(rows)), "E", draws=20)


def test_release_lock_includes_guardrails_and_loader():
    review.verify()
    files = review.manifest()["files"]
    assert "src/engine/weakPeakReview.ts" in files
    assert "src/engine/referenceProfile.ts" in files
    assert "backend/bench/specificity/mixed.py" in files


def test_explicit_download_uses_bounded_ranges_and_retries_only_failed_block(tmp_path):
    data = b"abcdefgh"
    ranges = []

    def serve(req):
        part = req.headers["Range"]
        ranges.append(part)
        if part == "bytes=3-5" and len(ranges) == 2:
            raise httpx.ReadTimeout("synthetic timeout")
        a, b = map(int, part[6:].split("-"))
        return httpx.Response(206, headers={"Content-Range": f"bytes {a}-{b}/8"}, content=data[a : b + 1])

    dest = tmp_path / "test"
    with httpx.Client(transport=httpx.MockTransport(serve)) as client:
        downloads.transfer(client, {"bytes": 8, "source": "https://example.invalid/data"}, dest, block=3)
    assert ranges == ["bytes=0-2", "bytes=3-5", "bytes=3-5", "bytes=6-7"]
    assert dest.read_bytes() == data


@pytest.mark.parametrize(
    "result",
    [
        httpx.Response(206, headers={"Content-Range": "bytes 1-2/3"}, content=b"ab"),
        httpx.Response(200, content=b"abcd"),
        httpx.Response(200, content=b"ab"),
    ],
)
def test_no_truncation_overflow_or_wrong_offset(tmp_path, result):
    with (
        httpx.Client(transport=httpx.MockTransport(lambda request: result)) as client,
        pytest.raises(ValueError),
    ):
        downloads.transfer(
            client, {"bytes": 3, "source": "https://example.invalid/data"}, tmp_path / "test", block=2
        )
