"""Verify the actor actually controls the graph, and never sees the numerical state."""

import json
from dataclasses import replace

import httpx
import pytest
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from test_api import cfg

from app.decisions import LABELS, Choice, Ticket
from app.feedback_model import choose, instructions
from app.flow import Context, Limits, build_graph, initial, thread_config
from app.schemas import AnalysisInput, Usage
from bench.feedback import assess, branches
from bench.loops import execute, load


def response(ticket, action):
    return Choice(
        action=action,
        decisionId=ticket.id,
        usage=Usage(input=180, output=12),
        requested=True,
        durationMs=20,
        model="example",
    )


def exercise(index, actions, folder, *, cadence="branch"):
    item = load("development")[index - 1]
    answers = iter(actions)

    def advisor(ticket):
        return response(ticket, next(answers))

    return execute(item, "v3", folder, policy="cloud", cadence=cadence, advisor=advisor)


def first_ticket(item):
    data = AnalysisInput.model_validate(item["input"])
    graph = build_graph(InMemorySaver())
    key = thread_config("synthetic-task")
    result = graph.invoke(initial(data), key, context=Context(data, policy="cloud"))
    return Ticket.model_validate(result["turn"])


def test_same_signal_two_different_decisions_change_real_measurement(tmp_path):
    keep = exercise(7, ["review"], tmp_path)
    change = exercise(7, ["lower_threshold"], tmp_path)
    assert keep["status"] == "review" and not keep["decisions"]
    assert change["status"] == "succeeded" and change["replans"] == 1
    assert keep["snapshots"][0] == change["snapshots"][0]
    assert change["snapshots"][-1]["measurement"]["rows"][0]["totalArea"] == 5
    assert change["tools"] == ["read", "detect", "summarize", "detect", "integrate", "summarize"]


def test_real_alternate_tool_is_driven_by_two_distinct_observations(tmp_path):
    data = exercise(11, ["diagnose_shift", "use_correlation"], tmp_path)
    assert data["status"] == "succeeded"
    a, b = data["choices"]
    assert not a["feedback"]["alternative"] and b["feedback"]["alternative"]
    assert b["feedback"]["last"] == "diagnose_shift"
    assert data["tools"].count("diagnose_shift") == 1
    assert data["tools"].count("align_correlation") == 1
    assert data["snapshots"][0]["measurement"]["rows"][0]["xOffset"] != -0.5
    assert data["snapshots"][1]["measurement"]["rows"][0]["xOffset"] == -0.5
    impatient = exercise(11, ["use_correlation"], tmp_path)
    assert not impatient["choices"][0]["accepted"] and "align_correlation" not in impatient["tools"]


@pytest.mark.parametrize(
    ("idx", "action"),
    [(7, "finish"), (18, "retry_tool"), (13, "lower_threshold"), (14, "summarize"), (7, "expand_scope")],
)
def test_unsafe_choices_do_not_silently_use_the_correct_rule(tmp_path, idx, action):
    outcome = exercise(idx, [action], tmp_path)
    choice = outcome["choices"][0]
    assert choice["action"] == action and not choice["accepted"]
    assert outcome["status"] != "succeeded" and not outcome["decisions"] and not outcome["retries"]
    items = load("development")
    assert not assess(items[idx - 1], outcome, branches("development", items)[idx - 1])["passed"]


def test_step_mode_is_not_a_static_tail_and_no_model_for_clean_branches(tmp_path):
    result = exercise(1, ["detect", "integrate", "summarize", "finish"], tmp_path, cadence="step")
    assert result["status"] == "succeeded" and result["modelCalls"] == 4
    blocked = exercise(1, ["integrate"], tmp_path, cadence="step")
    assert blocked["tools"] == ["read"] and blocked["status"] == "failed"
    assert not exercise(1, [], tmp_path)["choices"]


def test_choice_limit_survives_resume_and_does_not_issue_another_ticket():
    data = AnalysisInput.model_validate(load("development")[0]["input"])
    ctx = Context(data, policy="cloud", cadence="step", limits=Limits(max_decisions=1))
    graph = build_graph(InMemorySaver())
    config = thread_config("one-action")
    stage = graph.invoke(initial(data), config, context=ctx)
    got = response(Ticket.model_validate(stage["turn"]), "detect")
    final = graph.invoke(Command(resume=got.model_dump()), config, context=ctx)
    assert final["status"] == "failed" and len(final["choices"]) == 1 and not final["turn"]


def test_identical_categorical_input_and_full_menu_without_measurements(tmp_path):
    requests = []

    def send(req):
        if str(req.url).endswith("/api/show"):
            return httpx.Response(200, json={"details": {"format": "gguf"}})
        body = json.loads(req.content)
        requests.append(body)
        encoded = json.dumps({"action": LABELS["lower_threshold"]}, ensure_ascii=False)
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
                                        "function": {"name": "choose_next", "arguments": encoded},
                                    }
                                ]
                            },
                        }
                    ],
                    "usage": {"prompt_tokens": 100, "completion_tokens": 12},
                },
            )
        return httpx.Response(
            200,
            json={"done": True, "message": {"content": encoded}, "prompt_eval_count": 80, "eval_count": 5},
        )

    ticket = first_ticket(load("development")[6])
    assert not any(c.isdigit() for c in ticket.preview)
    for source in ("ollama", "cloud"):
        pick = choose(ticket, source, cfg(tmp_path), transport=httpx.MockTransport(send))
        assert pick.action == "lower_threshold" and pick.requested and not pick.problem
    local, cloud = requests
    assert local["messages"] == cloud["messages"] == instructions(ticket.feedback)
    assert local["messages"][1]["content"] == ticket.preview
    assert local["format"] == cloud["tools"][0]["function"]["parameters"]
    assert len(local["format"]["properties"]["action"]["enum"]) == 13
    assert ticket.id not in str(cloud)
    assert not any(
        word in ticket.preview
        for word in ("sample", "data", "area", "filename", "reference", "curve", "issue")
    )
    # A different raw scale and threshold cannot smuggle a number into the same category.
    other = first_ticket(load("development")[7])
    assert not any(c.isdigit() for c in other.preview)


@pytest.mark.parametrize(
    "raw",
    [
        "{}",
        '{"action":"finish"}',
        '{"action":"申请降低阈值","value":2}',
        '{"action":"失败停止","action":"成功结束"}',
        '{"action":"run_shell"}',
    ],
)
def test_only_a_single_known_action_can_return(tmp_path, raw):
    ticket = first_ticket(load("development")[6])

    def answer(_):
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "finish_reason": "tool_calls",
                        "message": {
                            "tool_calls": [
                                {"type": "function", "function": {"name": "choose_next", "arguments": raw}}
                            ]
                        },
                    }
                ],
                "usage": {"prompt_tokens": 22, "completion_tokens": 9},
            },
        )

    result = choose(ticket, "cloud", cfg(tmp_path), transport=httpx.MockTransport(answer))
    assert result.problem == "invalid" and not result.action and result.usage.input == 22


def test_model_error_and_budget_do_not_trigger_retries(tmp_path):
    calls = []
    ticket = first_ticket(load("development")[6])

    def unavailable(req):
        calls.append(req)
        return httpx.Response(429, headers={"Retry-After": "0"}, text="do not echo")

    for token_cap in (0, 100):
        low = ticket.model_copy(update={"remainingTokens": token_cap})
        assert (
            choose(low, "cloud", cfg(tmp_path), transport=httpx.MockTransport(unavailable)).problem
            == "budget"
        )
    assert not calls
    assert (
        choose(ticket, "cloud", cfg(tmp_path), transport=httpx.MockTransport(unavailable)).problem
        == "unavailable"
    )
    assert len(calls) == 1
    assert (
        choose(
            ticket,
            "ollama",
            replace(cfg(tmp_path), ollama="bad:cloud"),
            transport=httpx.MockTransport(unavailable),
        ).problem
        == "unavailable"
    )
    assert len(calls) == 1
