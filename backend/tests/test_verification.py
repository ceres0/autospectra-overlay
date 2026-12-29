import json
from dataclasses import replace

import pytest
from langgraph.checkpoint.memory import InMemorySaver
from sqlalchemy import select
from test_api import cfg, serve
from test_authorization import start
from test_feedback_api import allow, choice
from test_tasks import PATH, wait

from app.database import Task
from app.flow import Context, build_graph, initial, thread_config
from app.schemas import CreateTask
from app.tools import Batch
from bench.verification_cases import load


def body(other=19):
    curves = [
        {"data": [[i, v] for i, v in enumerate(y)], "xOffset": 0, "locked": False}
        for y in [[0, 0, 9, 6, 12, 12, 12, 12, 12], [0, 0, 100, 0, 0, other, 0, 0, 0]]
    ]
    return {
        "confirmLocal": True,
        "requestId": "verify-local-only",
        "cadence": "hybrid",
        "analysis": {
            "plan": {
                "skill": "report",
                "align": False,
                "scope": "full",
                "minProminencePct": 55,
                "minDistance": 0,
            },
            "curves": curves,
            "viewport": [0, 8],
        },
        "recovery": {"maxChanges": 1},
        "grant": {"confirmed": True, "resolveAll": True, "minProminencePct": 5},
    }


def run(request, *, policy="verified", invoke=Batch.run):
    task = CreateTask.model_validate(request)
    ctx = Context(
        task.analysis,
        grant=task.grant,
        recovery=task.recovery,
        cadence=task.cadence,
        revision_policy=policy,
        invoke=invoke,
    )
    return build_graph(InMemorySaver()).invoke(
        initial(task.analysis), thread_config("isolated-check"), context=ctx
    )


def test_exact_effect_and_risk_are_visible_after_restart(tmp_path):
    settings = replace(cfg(tmp_path), trace_path=str(tmp_path / "journal"))
    with serve(settings, tasks=True) as client:
        path = start(client, body())
        result = wait(client, path, "succeeded")
        preview, final = result["verification"]
        assert preview["outcome"] == "adjusted"
        assert (preview["proposedPct"], preview["chosenPct"], preview["ceilingPct"]) == (12.5, 22, 25)
        assert preview["findings"] == [
            dict(
                index=1,
                code="extra",
                originalCount=1,
                candidateCount=2,
                extraProminencePct=19,
                originalArea=100,
                candidateArea=119,
            )
        ]
        assert final["kind"] == "final" and final["outcome"] == "passed"
        assert [r["totalArea"] for r in result["snapshots"][-1]["measurement"]["rows"]] == [6, 100]
        assert result["automatic"][0]["after"]["minProminencePct"] == 22
        assert client.post(PATH, json=body()).json()["id"] == result["id"]
        assert sum(e["kind"] == "verified" for e in result["events"]) == 2
        with client.app.state.jobs.tx() as db:
            assert "curves" not in db.scalar(select(Task)).payload
    with serve(settings, tasks=True) as client:
        assert client.get(path).json()["verification"] == result["verification"]
    trace = (tmp_path / "journal").read_text()
    assert "verified" in trace and not any(
        v in trace for v in ("chosenPct", "extraProminencePct", "originalArea", "候选")
    )


@pytest.mark.parametrize("other", [25, 26, 40])
def test_no_common_cutoff_is_a_nonmutating_review(other):
    result = run(body(other))
    assert result["status"] == "review" and result["replans"] == 0 and not result["automatic"]
    assert result["verification"][0]["outcome"] == "blocked"
    assert result["snapshots"][0]["plan"]["minProminencePct"] == 55 and len(result["snapshots"]) == 1


def test_rejected_candidates_do_not_authorize_or_call_a_provider(tmp_path):
    payload = {**body(26), "policy": "cloud"}
    payload["recovery"]["brief"] = "尽量先照顾弱峰和面积"
    with serve(cfg(tmp_path), tasks=True) as client:
        result = wait(client, start(client, payload), "review")
        assert not result["turn"] and not result["choices"]
        assert "公共阈值" in result["message"]


def test_original_mode_keeps_manual_control():
    req = body()
    req.pop("grant")
    result = run(req)
    assert result["status"] == "waiting" and result["proposal"]["plan"]["minProminencePct"] == 12.5
    assert not result["verification"]


def test_numeric_audit_detects_an_internally_consistent_wrong_result():
    def altered(batch, tool):
        response = batch.run(tool)
        if tool == "integrate":
            row = batch.result.rows[1]
            row.peaks[0].area = 101
            row.totalArea = 101
        return response

    req = body(2)
    before = run(req, policy="aware", invoke=altered)
    checked = run(req, invoke=altered)
    assert before["status"] == "succeeded"
    assert (
        checked["status"] == "review" and checked["verification"][-1]["findings"][0]["code"] == "integral"
    )


def test_stale_correlation_cannot_certify_an_expanded_measurement():
    def channel(values, locked=False, offset=0):
        y = [0] * 32
        for i, v in values.items():
            y[i] = v
        return dict(data=[[i + offset, v] for i, v in enumerate(y)], locked=locked, xOffset=0)

    req = body()
    req["analysis"]["curves"] = [
        channel({1: 2, 2: 12}, True),
        channel({6: 2, 7: 9, 8: 2, 14: 2, 15: 10, 16: 2, 25: 100}, offset=0.5),
        channel({6: 2, 7: 10, 8: 2, 14: 2, 15: 9, 16: 2, 28: 100}),
    ]
    req["analysis"]["viewport"] = [1, 20]
    req["analysis"]["plan"].update(align=True, scope="viewport")
    req["grant"].update(maxShiftDelta=12, expandToFull=True)
    req["recovery"] = dict(maxChanges=2, brief="先改善对齐，再补全边界")
    old = run(req, policy="aware")
    now = run(req)
    assert [a["kind"] for a in now["automatic"]] == ["use_correlation", "expand_scope"]
    assert old["status"] == "succeeded" and now["status"] == "review"
    assert now["verification"][-1]["findings"][0]["code"] == "alignment"


def test_model_sees_only_permitted_categories_and_still_uses_the_revised_cutoff(tmp_path):
    case = next(c for c in load("development") if c["family"] == "delayed")
    req = {
        **body(),
        "analysis": case["analysis"],
        "grant": case["grant"],
        "policy": "cloud",
        "recovery": {"maxChanges": 2, "brief": "尽量补全边界和找回弱峰"},
    }
    # Put a second candidate inside the viewport so a safe adjusted threshold is
    # needed. The two scope probes must agree before an external choice can occur.
    for r, role in zip(req["analysis"]["curves"], case["oracle"]["roles"], strict=True):
        if role == "preserve":
            for i in range(55, len(r["data"])):
                r["data"][i][1] = r["data"][0][1]
            r["data"][42][1] = r["data"][0][1] + 19 * (r["data"][10][1] - r["data"][0][1]) / 100
    req["grant"]["minProminencePct"] = 1
    asks = []

    def answer(request):
        asks.append(json.loads(request.content))
        return choice("lower_threshold")

    with serve(cfg(tmp_path), answer, tasks=True) as client:
        path = start(client, req)
        pending = wait(client, path, "waiting")
        assert not asks and pending["turn"] and pending["verification"][0]["outcome"] == "adjusted"
        assert client.post(path + "/consult", json=allow(pending["turn"])).status_code == 200
        final = wait(client, path, "succeeded")
        assert len(asks) == 1
        assert final["automatic"][0]["after"]["minProminencePct"] == pending["verification"][0]["chosenPct"]
        assert final["automatic"][0]["source"] == "model"
        assert not any(
            k in str(asks) for k in ("verification", "extraProminencePct", "index", "Area", "chosenPct")
        )
        assert not any(c.isdigit() for c in asks[0]["messages"][1]["content"])
