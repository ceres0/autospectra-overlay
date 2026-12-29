from dataclasses import replace

import httpx
import pytest
from test_api import PLAN, cfg, cloud_body, reply, serve

from app.config import Settings
from app.database import method_key
from app.schemas import Plan
from bench.plans import fixture_cases


def test_legacy_approval_only_when_explicit_host_and_intent_match(tmp_path):
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(200, json=reply())

    with serve(cfg(tmp_path), handler) as client:
        req = cloud_body()
        del req["approval"]["model"]
        assert client.post("/api/v1/plan", json=req).status_code == 200
        req["approval"]["model"] = None
        assert client.post("/api/v1/plan", json=req).status_code == 403
        req["approval"]["intent"] = "stale"
        assert client.post("/api/v1/plan", json=req).status_code == 403
        assert len(calls) == 1
        assert client.delete("/api/v1/methods/001").status_code == 400


def test_limited_retry_and_remote_metadata(tmp_path):
    calls = []

    def provider(req):
        calls.append(req)
        return httpx.Response(429, headers={"Retry-After": "0"})

    with serve(replace(cfg(tmp_path), max_model_calls=1), provider) as client:
        assert client.post("/api/v1/plan", json=cloud_body()).status_code == 429
        assert len(calls) == 1


def test_rejects_invalid_budget_and_nonlocal_alias(monkeypatch):
    monkeypatch.setenv("ASO_MAX_MODEL_CALLS", "0")
    with pytest.raises(ValueError):
        Settings.from_env()
    monkeypatch.setenv("ASO_MAX_MODEL_CALLS", "1")
    monkeypatch.setenv("ASO_TASK_TIMEOUT", "14")
    assert Settings.from_env().timeout_seconds == 14


@pytest.mark.parametrize(("literal", "text"), [(1e-5, "0.00001"), (1e-7, "1e-7"), (0.0, "0")])
def test_method_parameters_match_prior_numeric_canonicalization(literal, text):
    value = Plan.model_validate({**PLAN, "minDistance": literal})
    assert method_key(value).endswith('"minDistance":' + text + "}")


def test_fixed_corpus_and_exact_offline_routing():
    import asyncio

    from app.planning import IntentCompiler, Problem
    from app.schemas import PlanRequest

    async def run():
        compiler = IntentCompiler(Settings())
        counts = {"rule": 0, "model": 0, "reject": 0}
        try:
            for case in fixture_cases():
                try:
                    p = await compiler.prepare(PlanRequest(mode="smart", instruction=case["text"]))
                except Problem as e:
                    assert e.status == 422 and case["expected"] is None
                    counts["reject"] += 1
                else:
                    assert case["expected"] is not None
                    expected = Plan.model_validate(case["expected"])
                    p.constraints.verify(expected)
                    if p.direct:
                        assert p.direct == expected
                        counts["rule"] += 1
                    else:
                        assert p.intent == case["preview"] and p.intent
                        counts["model"] += 1
        finally:
            await compiler.close()
        return counts

    assert asyncio.run(run()) == {"rule": 45, "model": 106, "reject": 102}
