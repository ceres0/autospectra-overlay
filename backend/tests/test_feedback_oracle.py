"""Reachability and scoring checks use a reference driver, never a model score."""

from pathlib import Path

import pytest

from app.decisions import Choice
from app.schemas import Usage
from bench.feedback import assess, branches, steps
from bench.loops import execute, load


@pytest.mark.parametrize("suite", ["development", "holdout", "feedback"])
@pytest.mark.parametrize("cadence", ["branch", "step"])
def test_frozen_reference_is_reachable_and_retry_is_separate(tmp_path: Path, suite, cadence):
    items = load(suite)
    for item, b in zip(items, branches(suite, items), strict=True):
        v3 = execute(item, "v3", tmp_path)
        target = b if cadence == "branch" else steps(item, v3)
        assert target.count("retry_tool") == item["oracle"]["expectedRetries"]
        seq = iter(target)

        def reference(ticket, seq=seq):
            return Choice(
                decisionId=ticket.id,
                action=next(seq),
                usage=Usage(input=680, output=20),
                durationMs=1,
                requested=True,
                model="reference-driver",
            )

        # Test reference reachability independent of the deliberately tight
        # production budget, which is covered in a separate cap test.
        out = execute(
            item,
            "v3",
            tmp_path,
            policy="cloud",
            cadence=cadence,
            advisor=reference,
            decision_limits=(16, 16000),
        )
        assert assess(item, out, target)["passed"], (item["family"], target, out["sequence"])
        assert [c["action"] for c in out["choices"]] == target
        assert v3["tools"] == out["tools"]
        assert v3["snapshots"] == out["snapshots"]
