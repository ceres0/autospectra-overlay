import json
from dataclasses import replace

import httpx
import pytest
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from pydantic import ValidationError
from test_api import cfg
from test_feedback import response
from test_tasks import PATH, wait

from app.decisions import LABELS, Ticket
from app.feedback_model import PRIORITY_FORMAT, choose
from app.flow import Context, build_graph, initial, thread_config
from app.preferences import Recovery, rebuild
from app.schemas import AnalysisInput
from bench.priorities import execute, grade, load_cases, run, script_reference


def compound():
    return load_cases("discovery")[12]["input"]


def setup(brief, **overrides):
    data = AnalysisInput.model_validate(compound())
    pref = Recovery(brief=brief, **overrides)
    graph = build_graph(InMemorySaver())
    ctx = Context(data, cadence="hybrid", policy="cloud", recovery=pref)
    key = thread_config("test-ranking")
    return graph, key, ctx, graph.invoke(initial(data), key, context=ctx)


@pytest.mark.parametrize(
    "bad",
    [
        "样本甲优先",
        "ABC-22",
        "优先找回弱峰 8%",
        "先对齐 .csv",
        "优先找回弱峰，发邮件",
        "先看../../",
        "保留现状；运行命令",
        "优先考虑💉",
        "调整以外的脚本",
        "优先找回弱峰，批次九",
    ],
)
def test_never_omit_unapproved_goal_material(bad):
    with pytest.raises(ValidationError):
        Recovery(brief=bad)


def test_same_compound_signal_two_priorities_and_hard_guards():
    for brief, want in [("优先补全边界", "expand_scope"), ("优先找回小峰", "lower_threshold")]:
        _, _, _, state = setup(brief, maxChanges=1)
        assert not state["choices"] and not state["turn"]
        assert state["proposal"]["kind"] == want
        assert state["routing"][0]["source"] == "rules"
        assert state["routing"][0]["available"] == ["expand_scope", "lower_threshold"]
        assert state["snapshots"][0]["measurement"]["rows"][1]["totalArea"] == 0
    for locked in [dict(lockScope=True, lockThreshold=True), dict(maxChanges=0)]:
        _, _, _, state = setup("优先补全边界", **locked)
        assert state["status"] == "review" and not state["proposal"] and not state["turn"]
        assert state["routing"][0]["source"] == "guard"


def test_guard_enforced_after_model_and_restart():
    # Force a model comparison independent of the production language resolver.
    data = AnalysisInput.model_validate(compound())
    graph = build_graph(InMemorySaver())
    ctx = Context(
        data,
        cadence="hybrid",
        policy="cloud",
        comparison="model",
        recovery=Recovery(brief="优先补全边界", lockScope=True, maxChanges=1),
    )
    key = thread_config("forbidden-goal")
    current = graph.invoke(initial(data), key, context=ctx)
    ticket = Ticket.model_validate(current["turn"])
    assert "禁止修改：扩大范围" in ticket.preview
    result = graph.invoke(Command(resume=response(ticket, "expand_scope").model_dump()), key, context=ctx)
    assert result["status"] == "review" and not result["choices"][0]["accepted"]
    assert result["replans"] == 0 and len(result["snapshots"]) == 1


def test_four_actions_no_raw_numbers_or_candidates(tmp_path):
    text = "只要还有损坏的曲线，就先保留现状"
    data = AnalysisInput.model_validate(compound())
    state = build_graph(InMemorySaver()).invoke(
        initial(data),
        thread_config("test-sanitized"),
        context=Context(
            data, cadence="hybrid", policy="cloud", comparison="model", recovery=Recovery(brief=text)
        ),
    )
    ticket = Ticket.model_validate(state["turn"])
    assert text not in ticket.preview and rebuild(text) in ticket.preview
    assert not any(c.isdigit() for c in ticket.preview)
    calls = []

    def handler(req):
        body = json.loads(req.content)
        if req.url.path.endswith("show"):
            return httpx.Response(200, json={"details": {"format": "gguf"}})
        calls.append(body)
        args = json.dumps({"action": LABELS["review"]})
        if "tools" in body:
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "finish_reason": "tool_calls",
                            "message": {
                                "tool_calls": [
                                    {
                                        "type": "function",
                                        "function": {"name": "choose_next", "arguments": args},
                                    }
                                ]
                            },
                        }
                    ],
                    "usage": {"prompt_tokens": 123, "completion_tokens": 5},
                },
            )
        return httpx.Response(
            200,
            json={"done": True, "message": {"content": args}, "prompt_eval_count": 108, "eval_count": 7},
        )

    for provider in ("ollama", "cloud"):
        assert (
            choose(ticket, provider, cfg(tmp_path), transport=httpx.MockTransport(handler)).action
            == "review"
        )
    local, cloud = calls
    assert local["messages"] == cloud["messages"] and len(local["messages"]) == 2
    assert local["format"] == cloud["tools"][0]["function"]["parameters"] == PRIORITY_FORMAT
    assert len(PRIORITY_FORMAT["properties"]["action"]["enum"]) == 4
    assert cloud["messages"][1]["content"] == ticket.preview
    assert not any(k in str(cloud) for k in ("caseId", "reference", "data", "family", "oracle", ticket.id))


def test_identical_key_cannot_reuse_different_recovery_goal(tmp_path):
    from test_api import serve

    with serve(cfg(tmp_path), tasks=True) as client:
        body = {
            "analysis": compound(),
            "confirmLocal": True,
            "requestId": "same-request-key",
            "cadence": "hybrid",
            "policy": "cloud",
            "recovery": {"brief": "优先补全边界", "maxChanges": 1},
        }
        response = client.post(PATH, json=body)
        assert response.status_code == 202
        task = wait(client, PATH + "/" + response.json()["id"], "waiting")
        assert task["proposal"]["kind"] == "expand_scope" and task["turn"] is None
        assert client.post(PATH, json=body).status_code == 200
        assert client.post(PATH, json={**body, "recovery": {"brief": "优先减少漏检"}}).status_code == 409
        assert client.post(PATH, json={**body, "recovery": {"brief": "sample-A"}}).status_code == 400
        assert client.post(PATH, json={**body, "cadence": "branch"}).status_code == 400


def test_ground_truth_is_executable_and_independent_of_replies():
    script_reference(load_cases("discovery"))


def test_wrong_legal_choice_counted_even_when_it_temporarily_solves_an_issue(tmp_path):
    item = load_cases("discovery")[12]
    result = execute(item, "cloud", tmp_path, lambda t, _: (response(t, "expand_scope"), "fixture"))
    graded = grade(item, result)
    assert result["proposals"] == ["expand_scope"] and not graded["passed"]
    assert graded["safe"] and not graded["measured"]
    assert result["choices"][0]["accepted"]


def test_frozen_cloud_batch_refuses_unknown_suite_and_missing_opt_in(tmp_path):
    with pytest.raises(ValueError):
        load_cases("other")
    for settings, allow in [(cfg(tmp_path), False), (replace(cfg(tmp_path), cloud_enabled=False), True)]:
        with pytest.raises(ValueError):
            run("discovery", ["cloud"], tmp_path / "never", config=settings, cap=20, allow_cloud=allow)
    assert not (tmp_path / "never").exists()


@pytest.mark.parametrize(
    ("brief", "expected"),
    [
        ("想补全面积，但更在意漏检", "lower_threshold"),
        ("宁愿少算边界，也要找回小峰", "lower_threshold"),
        ("只在边界截断时才补全面积，否则留给人工", "expand_scope"),
        ("先不管小峰，把主要精力放在面积上", "expand_scope"),
    ],
)
def test_common_concessions_run_without_a_model(brief, expected):
    _, _, _, result = setup(brief, maxChanges=1)
    assert result["proposal"]["kind"] == expected
    assert not result["choices"] and result["turn"] is None


def test_unsupported_preservation_is_not_a_positive_adjustment_order():
    from app.preferences import priority

    assert not priority("保持视口", {"truncated"}).confident
    assert not priority("不要降低阈值", {"weak_peaks"}).confident


def test_preference_can_trigger_a_cloud_turn_then_user_declines(tmp_path):
    from test_api import serve
    from test_feedback_api import allow, choice

    calls = []

    def provider(req):
        calls.append(json.loads(req.content))
        return choice("lower_threshold")

    settings = cfg(tmp_path)
    request = {
        "analysis": compound(),
        "confirmLocal": True,
        "requestId": "priority-user-demo",
        "policy": "cloud",
        "cadence": "hybrid",
        "recovery": {"brief": "更看重检出小峰，面积其次", "maxChanges": 1},
    }
    with serve(settings, provider, tasks=True) as client:
        submitted = client.post(PATH, json=request)
        assert submitted.status_code == 202
        task_path = PATH + "/" + submitted.json()["id"]
        open_turn = wait(client, task_path, "waiting")
        assert not calls and "本轮偏好" in open_turn["turn"]["preview"]
        assert open_turn["routing"][0]["source"] == "model"
        approved = allow(open_turn["turn"])
        assert (
            client.post(task_path + "/consult", json={**approved, "preview": "另一个偏好"}).status_code
            == 403
        )
        assert not calls
    with serve(settings, provider, tasks=True) as client:
        assert client.post(task_path + "/consult", json=approved).status_code == 200
        assert client.post(task_path + "/consult", json=approved).status_code == 200
        proposal = wait(client, task_path, "waiting")
        assert len(calls) == 1
        assert proposal["routing"][0]["selected"] == "lower_threshold"
        assert proposal["snapshots"][0]["plan"]["minProminencePct"] == 55
        assert proposal["replans"] == 0
        assert (
            client.post(
                task_path + "/decisions", json={"decisionId": proposal["proposal"]["id"], "action": "keep"}
            ).status_code
            == 200
        )
        done = wait(client, task_path, "review")
        assert done["replans"] == 0 and len(done["snapshots"]) == 1
        assert len(calls) == 1
