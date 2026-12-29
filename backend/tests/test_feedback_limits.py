import json
from dataclasses import replace
from pathlib import Path

import httpx
import pytest
from langgraph.checkpoint.memory import InMemorySaver
from test_api import cfg
from test_feedback import first_ticket, response

from app.decisions import LABELS, Choice, Ticket
from app.feedback_model import choose
from app.flow import Context, build_graph, initial, thread_config
from app.schemas import AnalysisInput, Usage
from bench.feedback import benchmark
from bench.loops import execute, load


def test_cap_usage_and_missing_usage_are_not_allowed(tmp_path: Path):
    ticket = first_ticket(load("development")[6])

    def send(req):
        if req.url.path.endswith("/show"):
            return httpx.Response(200, json={"details": {"format": "gguf"}})
        return httpx.Response(
            200, json={"done": True, "message": {"content": json.dumps({"action": LABELS["finish"]})}}
        )

    got = choose(ticket, "ollama", cfg(tmp_path), transport=httpx.MockTransport(send))
    assert got.problem == "unmetered" and got.requested

    def over(t: Ticket):
        return Choice(
            decisionId=t.id,
            action="lower_threshold",
            usage=Usage(input=t.remainingTokens, output=2),
            durationMs=0,
            requested=True,
        )

    run = execute(load("development")[6], "v3", tmp_path, policy="ollama", advisor=over)
    assert run["choices"][0]["problem"] == "budget"
    assert not run["decisions"] and not run["replans"]


def test_identical_multifault_observation_supports_distinct_safe_next_actions():
    original = load("development")[8]["input"]
    original["plan"]["minProminencePct"] = 55
    original["curves"].append(
        {"data": [[0, 0], [1, 0], [2, 9], [2.5, 6], [3, 12], [4, 12]], "xOffset": 0, "locked": False}
    )
    # Make the cropped peak prominent within the viewport.
    original["curves"][0]["data"] = [[0, 0], [1, 1], [2, 8], [3, 1], [4, 0]]
    data = AnalysisInput.model_validate(original)
    decisions = []
    for action in ("lower_threshold", "expand_scope", "review"):
        graph = build_graph(InMemorySaver())

        def pick(ticket, action=action):
            decisions.append(ticket.preview)
            return response(ticket, action)

        state = graph.invoke(
            initial(data), thread_config(action), context=Context(data, policy="ollama", decide=pick)
        )
        if action == "review":
            assert state["status"] == "review" and not state["proposal"]
        else:
            assert state["status"] == "waiting" and state["proposal"]["kind"] == action
        assert state["plan"] == data.plan.model_dump()
    assert len(decisions) == 3 and len(set(decisions)) == 1


def test_benchmark_requires_opt_in_and_frozen_suite(tmp_path):
    with pytest.raises(ValueError):
        benchmark("other", "local", cfg=cfg(tmp_path), out=tmp_path / "out", cap=5)
    with pytest.raises(ValueError):
        benchmark("feedback", "cloud", cfg=cfg(tmp_path), out=tmp_path / "out", cap=5)
    with pytest.raises(ValueError):
        benchmark(
            "feedback",
            "cloud",
            cfg=replace(cfg(tmp_path), cloud_enabled=False),
            out=tmp_path / "out",
            cap=5,
            allow_cloud=True,
        )

    def never(_):
        raise AssertionError("no provider on dry run")

    result = benchmark(
        "feedback",
        "cloud",
        cfg=cfg(tmp_path),
        out=tmp_path / "out",
        cap=28,
        dry=True,
        transport=httpx.MockTransport(never),
    )
    assert result["actualRequests"] == 0 and result["expectedDecisions"] == 23
    with pytest.raises(FileExistsError):
        benchmark("feedback", "cloud", cfg=cfg(tmp_path), out=tmp_path / "out", cap=28, dry=True)


def test_synthetic_budget_refuses_extra_calls(tmp_path):
    requests = []

    def send(req):
        requests.append(req)
        return httpx.Response(200, json={"choices": []})

    with pytest.raises(RuntimeError, match="ceiling"):
        benchmark(
            "development",
            "cloud",
            cfg=cfg(tmp_path),
            out=tmp_path / "experiment",
            cap=1,
            allow_cloud=True,
            transport=httpx.MockTransport(send),
        )
    assert len(requests) == 1
    assert (tmp_path / "experiment/attempts.ndjson").read_text().count("\n") == 1
