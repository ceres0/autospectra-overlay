import numpy as np
import pytest

from bench.mrm import mrmhub as hub
from bench.mrm.corpus import Signal


def test_explicit_mi_and_exported_method_override():
    labels = [""] * 19
    labels[7] = "Example Results"
    labels[13] = "Example D (ISTD) Results"
    fields = [""] * 7 + ["RT", "Area", "FWHM", "MI", "", ""] + ["RT", "Area", "Height", "FWHM", "MI", ""]
    record = [""] * 7 + ["1", "90", ".1", "True", "", ""] + ["1", "100", "22", ".1", "False", ""]
    assert hub.reference_row(labels, fields, record, 0) == ("example", "analyte", True, 1.0, 90.0)
    assert hub.reference_row(labels, fields, record, 1) == ("example d", "standard", False, 1.0, 100.0)
    record[10] = "0"
    with pytest.raises(ValueError, match="flag"):
        hub.reference_row(labels, fields, record, 0)
    metadata = {
        "Precursor_Ion": "10",
        "Product_Ion": "4",
        "RT (w.r.t. reference sample)": "2",
        "chromatogram_index (override)": "",
    }
    x = np.arange(5.0)
    channels = {("+", 10, 4): [(2, x, 10 * x), (3, x, x)]}
    assert hub.channels_for_feature(metadata, channels) is None
    metadata["chromatogram_index (override)"] = "3"
    i, signal, override = hub.channels_for_feature(metadata, channels)
    assert override and i == 3 and signal.center == 2
    assert signal.y[1] == 1


def test_reporting_hold_preserves_measurement_and_queue_denominator():
    entry = hub.Entry(1, 1, "analyte", "QC", Signal(np.arange(5), np.arange(5), 1), 2, False, 1, 100, True)
    raw = [[1, 77, 5, 0.7, 1.2]]

    def peak(rt, area):
        return {"peak": {"rt": rt, "integral": {"start": 0.7, "end": 1.2, "area": area}}}

    r = hub.grade(
        entry, raw, [peak(1.1, 95), peak(1, 77), {**peak(1.1, 105), "quality": {"recommend": False}}]
    )
    assert r["queued"] and r["predictions"]["ifAccepted"]["area"] == 105
    s = hub.panel([r])["manual"]
    assert s["advised"]["agreement5"] is None and s["advised"]["joint5"] == 0
    assert s["refined"]["joint5"] == 1 and s["current"]["joint5"] == 0
    assert hub.prediction(entry, [1.101, 100, 1, 1.2])["outcome"] == "wrong"
