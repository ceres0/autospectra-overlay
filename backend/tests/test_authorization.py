"""A local measurement grant is independent of provider consent and of all other tasks."""

import json
from copy import deepcopy
from dataclasses import replace

import pytest
from sqlalchemy import select
from test_api import cfg, serve
from test_feedback_api import allow, choice
from test_tasks import PATH, wait

from app.database import Task
from app.schemas import CreateTask
from bench.priorities import load_cases


def request(brief="先找回弱峰，再补全边界", **overrides):
    return dict(
        analysis=load_cases("audit")[0]["input"],
        confirmLocal=True,
        requestId="scoped-task-test",
        recovery=dict(brief=brief, maxChanges=2),
        cadence="hybrid",
        policy="deterministic",
        grant=dict(confirmed=True, resolveAll=True, expandToFull=True, minProminencePct=5, **overrides),
    )


def start(client, body):
    reply = client.post(PATH, json=body)
    assert reply.status_code == 202, reply.text
    return PATH + "/" + reply.json()["id"]


def test_recalculates_twice_without_simulating_user_approval(tmp_path):
    config = replace(cfg(tmp_path), trace_path=str(tmp_path / "scoped.trace"))
    body = request()
    with serve(config, tasks=True) as client:
        url = start(client, body)
        result = wait(client, url, "succeeded")
        assert not result["proposal"] and not result["turn"] and not result["choices"]
        assert [s["kind"] for s in result["automatic"]] == ["lower_threshold", "expand_scope"]
        assert result["automatic"][0]["after"]["minProminencePct"] == 12.5
        assert [[r["totalArea"] for r in s["measurement"]["rows"]] for s in result["snapshots"]] == [
            [245, 0],
            [245, 210],
            [350, 210],
        ]
        events = result["events"]
        assert sum(e["kind"] == "replanned" for e in events) == 2
        assert all(e["kind"] not in ("waiting", "decision") for e in events)
        assert client.post(PATH, json=body).status_code == 200
        altered = deepcopy(body)
        altered["grant"]["minProminencePct"] = 6
        assert client.post(PATH, json=altered).status_code == 409
        assert client.post(PATH, json={**body, "grant": None}).status_code == 409
        with client.app.state.jobs.tx() as db:
            stored = db.scalar(select(Task))
            assert "curves" not in stored.payload and stored.payload["grant"]["confirmed"]
    with serve(config, tasks=True) as client:
        assert client.get(url).json()["automatic"] == result["automatic"]
        assert client.delete(url).status_code == 204
    text = (tmp_path / "scoped.trace").read_text()
    assert not any(k in text for k in ("弱峰", "minProminencePct", "grant", "requestId", "curves"))


@pytest.mark.parametrize(
    "update",
    [
        dict(confirmed=1),
        dict(confirmed=False),
        dict(resolveAll=1),
        dict(allowCloud=True),
        dict(minProminencePct=-1),
        dict(minProminencePct=55),
        dict(minProminencePct="0"),
        dict(maxShiftDelta=1),
        dict(expandToFull=False, minProminencePct=None),
    ],
)
def test_grant_is_explicit_and_strict(update):
    body = request()
    body["grant"].update(update)
    with pytest.raises(ValueError):
        CreateTask.model_validate(body)


def test_invalid_task_combinations_rejected(tmp_path):
    body = request()
    with serve(cfg(tmp_path), tasks=True) as client:
        for update in [
            dict(cadence="branch"),
            dict(recovery=None),
            dict(recovery={}),
            dict(recovery={"maxChanges": 0}),
            dict(recovery={"lockScope": True}),
            dict(recovery={"lockThreshold": True}),
            dict(grant=None, recovery={"maxChanges": 3}),
            dict(recovery={"maxChanges": 4}),
            dict(revision_policy="initial"),
        ]:
            assert client.post(PATH, json={**body, **update}).status_code == 400


def test_cloud_preapproval_is_never_implied_and_survives_reopen(tmp_path):
    observed = []

    def handler(r):
        observed.append(json.loads(r.content))
        return choice("lower_threshold")

    body = request("尽量补齐边界和找回弱峰")
    body["policy"] = "cloud"
    settings = cfg(tmp_path)
    with serve(settings, handler, tasks=True) as client:
        url = start(client, body)
        pending = wait(client, url, "waiting")
        assert pending["turn"] and not pending["proposal"] and not pending["automatic"]
        assert not observed
        msg = pending["turn"]["preview"]
        assert "解决全部" in msg and not any(c.isdigit() for c in msg)
        auth = allow(pending["turn"])
        assert client.post(url + "/consult", json={**auth, "preview": "不匹配"}).status_code == 403
        assert not observed
    with serve(settings, handler, tasks=True) as client:
        assert client.post(url + "/consult", json=auth).status_code == 200
        assert client.post(url + "/consult", json=auth).status_code == 200
        completed = wait(client, url, "succeeded")
        assert completed["replans"] == 2 and len(observed) == 1
        assert [s["source"] for s in completed["automatic"]] == ["model", "rules"]
        assert observed[0]["messages"][1]["content"] == msg
        assert not any(
            k in str(observed) for k in ("minProminencePct", "grant", "maxShiftDelta", "data", "requestId")
        )


def test_manual_mode_and_explicit_stop_never_auto_approve(tmp_path):
    with serve(cfg(tmp_path), tasks=True) as client:
        body = request()
        pending = wait(client, start(client, {**body, "grant": None}), "waiting")
        assert pending["proposal"] and not pending["automatic"]
        body = request("先人工复核")
        body.update(requestId="another-request", policy="cloud")
        held = wait(client, start(client, body), "review")
        assert not held["turn"] and not held["automatic"] and not held["choices"]


@pytest.mark.parametrize(("floor", "status"), [(18, "succeeded"), (25, "succeeded"), (25.001, "review")])
def test_safe_floor_is_a_bound_not_a_target_to_bypass(tmp_path, floor, status):
    body = request()
    body["grant"]["minProminencePct"] = floor
    with serve(cfg(tmp_path), tasks=True) as client:
        done = wait(client, start(client, body), status)
        assert all(s["plan"]["minProminencePct"] >= floor for s in done["snapshots"])
        if status == "succeeded":
            assert done["snapshots"][-1]["plan"]["minProminencePct"] == floor
            assert done["snapshots"][-1]["measurement"]["rows"][1]["totalArea"] == 210
        else:
            assert "lower_threshold" not in [s["kind"] for s in done["automatic"]]


def test_outside_amplitude_changes_priority_before_using_the_last_threshold_edit(tmp_path):
    body = request()
    signal = body["analysis"]["curves"][1]["data"]
    signal[-1][1] = 1681
    with serve(cfg(tmp_path), tasks=True) as client:
        done = wait(client, start(client, body), "succeeded")
        assert [r["kind"] for r in done["automatic"]] == ["expand_scope", "lower_threshold"]
        assert "相对突出度" in done["routing"][0]["reason"]
        assert done["snapshots"][-1]["plan"]["minProminencePct"] == 5


def test_expanding_scope_cannot_change_horizontal_offsets_without_permission(tmp_path):
    body = request()
    body["analysis"]["plan"]["align"] = True
    body["analysis"]["curves"][1] = deepcopy(body["analysis"]["curves"][0])
    body["analysis"]["curves"][0]["locked"] = False
    body["analysis"]["curves"][0]["data"][-1][1] = 2000
    body["grant"] = dict(confirmed=True, resolveAll=True, expandToFull=True)
    with serve(cfg(tmp_path), tasks=True) as client:
        result = wait(client, start(client, body), "review")
        assert not result["automatic"] and result["snapshots"][0]["plan"]["scope"] == "viewport"
        assert any(f["code"] == "truncated" for f in result["snapshots"][0]["findings"])
        body["requestId"] = "allowed-scope-test"
        body["grant"]["maxShiftDelta"] = 12
        changed = wait(client, start(client, body), "review")
        assert changed["automatic"][0]["offsetDeltas"] == {"0": -12.0}


@pytest.mark.parametrize(
    ("brief", "first"),
    [
        ("找回弱峰优先于补全边界", "lower_threshold"),
        ("先考虑补足峰尾或者减少漏检，更在意后者", "lower_threshold"),
        ("即使要找回弱峰，也更看重补足面积", "expand_scope"),
        ("与弱峰相比，更关心边界", "expand_scope"),
    ],
)
def test_explicit_comparison_can_avoid_provider(tmp_path, brief, first):
    body = request(brief)
    body["policy"] = "cloud"
    with serve(cfg(tmp_path), tasks=True) as client:
        done = wait(client, start(client, body), "succeeded")
        assert not done["choices"] and done["automatic"][0]["kind"] == first


def test_do_not_rank_conditional_or_multiple_comparisons():
    from app.authorization import comparison

    for text in (
        "如果有弱峰则更看重位置，否则补足边界",
        "更在意边界，更看重弱峰",
        "若有位置偏差，更重视弱峰",
    ):
        assert comparison(text) is None


def test_declared_success_is_checked_against_the_actual_signal(tmp_path):
    from bench.authorized import execute
    from bench.authorized_cases import load

    case = load("interaction")[12]
    case["recovery"]["brief"] = "先找回弱峰，再补全边界"
    before = execute(case, "selective", "rules", tmp_path, None)
    after = execute(case, "aware", "rules", tmp_path, None)
    assert before["status"] == "succeeded" and before["score"]["badSuccess"]
    assert before["snapshots"][-1]["measurement"]["rows"][1]["totalArea"] == 504
    assert after["score"]["complete"] and after["score"]["numbers"]
    assert after["snapshots"][-1]["measurement"]["rows"][1]["totalArea"] == 396
    assert [s["kind"] for s in after["automatic"]] == ["expand_scope", "use_correlation"]


def test_same_preference_different_local_measurement_can_change_first_repair(tmp_path):
    from bench.authorized import execute
    from bench.authorized_cases import load

    rows = load("interaction")
    assert rows[0]["recovery"]["brief"] == rows[6]["recovery"]["brief"]
    for item, first in [(rows[0], "use_correlation"), (rows[6], "expand_scope")]:
        result = execute(item, "aware", "cloud", tmp_path, None)
        assert result["score"]["handsFree"] and result["automatic"][0]["kind"] == first
        assert not result["choices"] and len(result["automatic"]) == 2
