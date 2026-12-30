"""Small generated contracts for the public-data adapter. No external files or internet."""

import base64
import io
import json
import zlib
from collections import Counter
from dataclasses import replace
from zipfile import ZipFile

import numpy as np
import pytest

from bench.mrm import baseline, corpus, evaluate, metrics, source


def xml_array(code, values, *, unit="", compressed=False):
    payload = np.array(values, dtype="<f8").tobytes()
    kind = "MS:1000574" if compressed else "MS:1000576"
    if compressed:
        payload = zlib.compress(payload)
    return (
        f'<binaryDataArray><cvParam accession="{code}" unitAccession="{unit}"/>'
        f'<cvParam accession="MS:1000523"/><cvParam accession="{kind}"/>'
        f"<binary>{base64.b64encode(payload).decode()}</binary></binaryDataArray>"
    )


def test_offline_instrument_and_workbook_reader():
    blob = (
        '<mzML xmlns="urn:sample"><chromatogram index="2" defaultArrayLength="5">'
        '<cvParam accession="MS:1001473"/><cvParam accession="MS:1000129"/>'
        '<cvParam accession="MS:1000827" value="20.12"/><cvParam accession="MS:1000827" value="8"/>'
        + xml_array("MS:1000595", [0, 30, 60, 90, 120], unit="UO:0000010", compressed=True)
        + xml_array("MS:1000515", [0, 1, 9, 1, 0])
        + "</chromatogram></mzML>"
    )
    item = source.chromatograms(blob.encode())[("-", 20.1, 8.0)][0]
    assert item[0] == 2
    assert item[1].tolist() == [0, 0.5, 1, 1.5, 2]
    assert item[2].tolist() == [0, 1, 9, 1, 0]
    with pytest.raises(ValueError, match="minutes or seconds"):
        source.chromatograms(blob.replace("UO:0000010", "unknown").encode())
    with pytest.raises(ValueError, match="Truncated"):
        source.chromatograms(blob.replace('Length="5"', 'Length="6"').encode())
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr("xl/sharedStrings.xml", "<sst><si><t>Time</t></si></sst>")
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            '<sheet><row><c r="AA1" t="s"><v>0</v></c><c r="AC1" t="inlineStr">'
            '<is><t>Peak</t></is></c><c r="AD1"><v>0</v></c></row></sheet>',
        )
    assert source.sheet(buffer.getvalue()) == [{27: "Time", 29: "Peak", 30: "0"}]


def test_file_integrity_and_split_design(tmp_path):
    p = tmp_path / "copy.xlsx"
    p.write_bytes(b"new data")
    with pytest.raises(ValueError, match="integrity"):
        source.verify(p, p.name, source.sha(b"old data"))
    assert corpus.specimen("20200101HEK293_MeOH-ACN_0-1ppmAcCoA.mzML") == corpus.specimen(
        "20200102hek_MeOH_ACN_0-1ppmAcCoA.mzML"
    )
    with pytest.raises(ValueError):
        corpus.specimen("unknown.mzML")
    parts = corpus.SPLITS
    development = set(parts["fit"][1] + parts["validation"][1])
    assert development.isdisjoint(parts["test"][1] + parts["external"][1])
    assert set(parts["external"][0]).isdisjoint(parts["test"][0] + parts["fit"][0] + parts["validation"][0])


def test_primary_channel_excludes_explicit_qualifiers_without_reading_areas():
    row = {1: "X", 4: "12C", 7: "1", 8: "1", 9: "1", 10: "Positive", 11: "20", 12: "5"}
    db = [{}, row, {**row, 8: "0", 12: "6"}]
    book = [
        {1: " x ", 6: "Qualifier (20 -> 5)"},
        dict(enumerate(["Area", "Height", "RT", "Int. Start", "Int. End"], 1)),
    ]
    manual = [{10: "X"}, {10: "Score"}]
    assert list(corpus.targets(db, book, manual)) == [(None, (1, 1, 10, ("+", 20, 6), 1, True))]
    # Never choose between two apparent primaries by peak magnitude or closeness to an area.
    db.append({**row, 8: "0", 12: "7"})
    assert list(corpus.targets(db, book, manual)) == [("ambiguousPrimary", None)]


def test_ambiguity_missing_reference_and_reportability_are_separate():
    key = ("+", 20, 6)
    data = (1, np.arange(5.0), np.array([0, 1, 2, 1, 0]))
    record = (1, 1, 10, key, 2, False)
    stats = Counter()

    def pair(inputs, labels, mapping=None):
        return list(
            corpus.pair_injection({key: inputs}, mapping or [(None, record)], labels, {10: "0"}, stats)
        )

    assert not pair([data, data], {1: "0"})
    assert not pair([data], {1: "0"}, [(None, record), (None, record)])
    assert not pair([data], {})
    assert not pair([data], {1: "9", 3: "2", 4: "2", 5: "3"})
    assert pair([data], {1: "0"})[0][3].concordant
    assert not pair([data], {1: "9", 3: "2", 4: "1", 5: "3"})[0][3].concordant
    assert stats == Counter(
        allTargets=7, ambiguousSegment=1, sharedQuantifierTrace=2, incompleteReference=2, eligible=2
    )


def example(area=100, report=2):
    x = np.arange(101) / 50
    signal = corpus.Signal(x, 1000 * np.exp(-0.5 * ((x - 1) / 0.08) ** 2), 1.0)
    ref = corpus.Reference(
        1,
        0.86,
        1.14,
        area,
        1,
        report,
        (area > 0 and report == 2) or (area == 0 and report == 0),
        0.85,
        1.15,
    )
    return corpus.Example("example", 1, ("unknown", "sample", "0"), 1, 2, signal, ref, False)


def test_one_wrong_apex_is_one_incorrect_record_and_both_detection_errors():
    yes, no = example(), example(0, 0)
    cases = [yes, yes, yes, no, no]
    preds = [[1.1, 105], [1.11, 100], None, [1.3, 0], None]
    s = metrics.score(cases, preds)
    assert (s["tp"], s["tn"], s["fp"], s["fn"], s["wrongPeak"], s["miss"]) == (1, 1, 2, 2, 1, 1)
    assert s["accuracy"] == 2 / 5 and s["within5"] == 1 and s["joint5"] == 1 / 3
    assert s["strictRT"]["tp"] == 0 and s["boundaries"]["tp"] == 2
    assert not metrics.match(yes.truth, [1.14, 100], rt=None)
    assert metrics.score([no], [None])["agreement5"] is None
    assert metrics.all_peaks([yes, no], [[[1.1, 105], [1.3, 0]], []])["exact"] == 1
    s = metrics.compare(cases, {"one": preds, "two": [[1, 106], None, None, None, None]})
    assert s["one"]["agreement5"] == 1 and s["two"]["agreement5"] == 0


def test_human_decision_does_not_imply_available_area():
    yes = example()
    missing = replace(yes, truth=replace(yes.truth, review_right=None))
    cases = [example(0, 2), example(50, 0), example(20, 1), missing, yes]
    result = metrics.score(cases, [[1, 88], None, [1, 20], [1, 100], [1, 103]])
    s = result["manual"]
    assert s["total"] == 3 and s["accuracy"] == 1 and s["areaCompared"] == 1
    assert s["excluded"] == {"uncertain": 1, "noInterval": 1}
    assert result["accuracy"] == 0.6


def test_actual_typescript_scoring_is_blind_to_reference_and_keeps_measurement():
    a = example()
    b = replace(example(0, 0), target=2)
    models = [json.loads(evaluate.MODEL.read_text())]
    signals = [a.signal, b.signal]
    result = evaluate.forecast(signals, models)
    assert result[0] == result[1]
    assert result[0][1]["peak"]["integral"]["area"] > 0
    result[1][1]["quality"]["recommend"] = False
    summary, rows = evaluate.assemble([a, b], baseline.full(signals), result, ["screen", "refined"])
    assert rows[1]["predictions"]["advised"]["area"] is None
    assert rows[1]["predictions"]["refined"]["area"] == rows[0]["predictions"]["refined"]["area"]
    assert summary["targets"]["refined"]["reported"] == 2
    assert summary["targets"]["advised"]["reported"] <= 1
    assert "unknown" not in evaluate.JS
