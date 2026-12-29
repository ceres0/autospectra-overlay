import json
import time
from concurrent.futures import ThreadPoolExecutor
from threading import Event

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from test_api import cfg, serve
from test_tasks import BODY, SID

from app.flow import Context, Limits, build_graph, initial, thread_config
from app.schemas import AnalysisInput, CreateTask
from bench.loops import execute, load, score


def test_development_oracles_with_retry_budget(tmp_path):
    rows = load("development")
    for item in rows:
        result = execute(item, "v3", tmp_path)
        checks = score(item, result)
        assert checks["passed"], (item["id"], checks)
        assert result["retries"] <= 1
        assert result["replans"] <= 2
        assert len(result["tools"]) <= 24
        if item.get("fault", {}).get("type") == "transient":
            assert result["tools"].count(item["fault"]["at"]) == 2


def test_ignoring_numeric_or_approval_errors_cannot_pass(tmp_path):
    case = next(c for c in load("development") if c["family"] == "sliced_flanks")
    result = execute(case, "v3", tmp_path)
    result["snapshots"][-1]["measurement"]["rows"][0]["totalArea"] += 1
    result["decisions"][0]["action"] = "keep"
    result["tools"] = ["read", "integrate", "detect", "summarize"]
    checks = score(case, result)["checks"]
    assert not checks["numbers"] and not checks["decision"] and not checks["toolOrder"]


def test_cancel_during_tool_discards_its_result(tmp_path, monkeypatch):
    with serve(cfg(tmp_path), tasks=True) as client:
        service = client.app.state.jobs
        service.dispatch = lambda _: None
        task, _ = service.create(SID, CreateTask.model_validate(BODY))
        started, release = Event(), Event()
        # Pause inside the actual registry, after a worker has claimed the task.
        from app.tools import REGISTRY

        detect = REGISTRY["detect"]

        def wait(batch, row):
            started.set()
            release.wait(3)
            return detect(batch, row)

        monkeypatch.setitem(REGISTRY, "detect", wait)
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(service.run, task.id)
            assert started.wait(5)
            cancelled = service.cancel(SID, task.id)
            release.set()
            future.result()
        latest = service.view(SID, task.id)
        assert latest.revision == cancelled.revision
        assert latest.status == "cancelled" and not latest.snapshots


def test_approval_and_no_signal_do_not_loop():
    item = next(c for c in load("development") if c["family"] == "weak_full")
    data = AnalysisInput.model_validate(item["input"])
    graph = build_graph(InMemorySaver())
    conf = thread_config("bounded-run")
    ctx = Context(data, limits=Limits(max_replans=1))
    out = graph.invoke(initial(data), conf, context=ctx)
    assert out["status"] == "waiting" and out["steps"] == 3
    previous = json.dumps(out["snapshots"][0])
    decision = {"decisionId": out["proposal"]["id"], "action": "approve"}
    final = graph.invoke(Command(resume=decision), conf, context=Context(data, limits=ctx.limits))
    assert final["status"] == "succeeded" and final["replans"] == 1
    assert json.dumps(final["snapshots"][0]) == previous
    assert final["snapshots"][-1]["reusedTools"] == ["read"]
    assert final["snapshots"][0]["measurement"]["rows"][0]["peaks"] == []


def test_clock_budget_interrupts_before_computing():
    analysis = AnalysisInput.model_validate(BODY["analysis"])
    ctx = Context(analysis, limits=Limits(seconds=0.001))
    ctx.started = time.perf_counter() - 1
    out = build_graph(InMemorySaver()).invoke(initial(analysis), thread_config("deadline"), context=ctx)
    assert out["status"] == "failed" and out["steps"] == 0


def test_drift_proposal_matches_the_confirmed_decimal():
    from app.config import ROOT

    rows = (ROOT / "test/fixtures/agent-drift.csv").read_text().splitlines()
    points = [list(map(float, r.split(","))) for r in rows]
    data = AnalysisInput.model_validate(
        {
            "curves": [{"data": points, "xOffset": 0, "locked": False}],
            "viewport": [0, 100],
            "plan": {**BODY["analysis"]["plan"], "minProminencePct": 55, "scope": "full"},
        }
    )
    graph = build_graph(InMemorySaver())
    key = thread_config("drift")
    stage = graph.invoke(initial(data), key, context=Context(data))
    assert stage["proposal"]["plan"]["minProminencePct"] == 11.25307
    done = graph.invoke(
        Command(resume={"decisionId": stage["proposal"]["id"], "action": "approve"}),
        key,
        context=Context(data),
    )
    assert done["snapshots"][-1]["plan"] == stage["proposal"]["plan"]
    assert done["snapshots"][-1]["measurement"]["summary"]["peakCount"] == 2
