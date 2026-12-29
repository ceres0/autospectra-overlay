import json
import sqlite3
from dataclasses import replace
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.api import create_app
from app.config import Settings

HOST = "http://127.0.0.1:3210"
ORIGIN = {"Origin": HOST}
PLAN = {"skill": "report", "align": True, "scope": "viewport", "minProminencePct": 5, "minDistance": 0}
CLOUD = "https://tools.example/v1/chat/completions"
KEY = "test-not-a-real-credential"


def cfg(tmp_path: Path):
    return Settings(
        url=f"sqlite:///{tmp_path / 'methods.sqlite'}",
        ollama="qwen2.5:1.5b",
        cloud_enabled=True,
        cloud_key=KEY,
        cloud_endpoint=CLOUD,
        thinking="qwen-off",
    )


def serve(settings, handler=None, tasks=False):
    def no_network(request):
        raise AssertionError("unexpected network call")

    return TestClient(
        create_app(settings, transport=httpx.MockTransport(handler or no_network), enable_tasks=tasks),
        base_url=HOST,
        headers=ORIGIN,
    )


def test_migrate_legacy_methods_and_deduplicate(tmp_path):
    with sqlite3.connect(tmp_path / "methods.sqlite") as db:
        db.execute(
            "CREATE TABLE methods (id INTEGER PRIMARY KEY AUTOINCREMENT, parameters TEXT NOT NULL UNIQUE, createdAt INTEGER NOT NULL) STRICT"
        )
        db.execute("insert into methods values(17,?,200)", (json.dumps(PLAN, separators=(",", ":")),))
    with serve(cfg(tmp_path)) as client:
        path = "/api/v1/methods"
        assert client.get(path).json() == {"methods": [{"id": 17, "createdAt": 200, "plan": PLAN}]}
        assert client.post(path, json=PLAN).status_code == 200
        assert client.post(path, json={**PLAN, "skill": "detect"}).status_code == 201
        assert client.post(path, json={**PLAN, "minDistance": True}).status_code == 400
        assert client.post(path, json={**PLAN, "metadata": "private"}).status_code == 400
    with serve(cfg(tmp_path)) as client:
        assert [m["id"] for m in client.get(path).json()["methods"]] == [18, 17]
        assert client.delete(path + "/17").status_code == 204
        assert client.delete(path + "/17").status_code == 404


def test_origin_limits_and_model_consent(tmp_path):
    with serve(cfg(tmp_path)) as client:
        path = "/api/v1/plan"
        assert client.get("/healthz", headers={"Host": "malformed.example"}).status_code == 403
        assert client.post(path, json={}, headers={"Origin": "https://no.example"}).status_code == 403
        assert client.post(path, data={"unexpected": "value"}).status_code == 415
        assert client.post(path, json={"instruction": "x" * 5000}).status_code == 413
        simple = {"instruction": "先对齐再对当前视口积分并汇总", "mode": "smart"}
        res = client.post(path, json=simple)
        assert res.json() == {"mode": "smart", "plan": PLAN}
        receipt = json.loads(res.headers["x-analysis-receipt"])
        assert receipt["mode"] == "rules" and receipt["attempts"] == 0
        assert client.post(path, json={**simple, "mode": "cloud"}).status_code == 403
        assert (
            client.post(
                path,
                json={
                    **simple,
                    "mode": "cloud",
                    "approval": {
                        "host": "tools.example",
                        "model": "stale",
                        "intent": "先 对齐 再 对 当前 视口 积分 并 汇总",
                    },
                },
            ).status_code
            == 403
        )
        assert client.post(path, json={**simple, "endpoint": CLOUD}).status_code == 400
        assert client.post(path, json={**simple, "instruction": "峰面积要不要算？"}).status_code == 422
        r = client.post(path, json={**simple, "instruction": "把各条曲线全部跑一遍积分，最后汇总"})
        assert r.status_code == 409 and r.json()["recommend"] == "cloud"
        assert KEY not in str(client.get("/autospectra-overlay/").content)


def cloud_body():
    return {
        "mode": "cloud",
        "instruction": "全程积分并汇总，突出度 8.5%，峰距 0.32",
        "approval": {
            "host": "tools.example",
            "model": "qwen3.8-flash",
            "intent": "全程 积分 并 汇总 ， 指定突出度 ， 指定峰距",
        },
    }


def reply(name="report", args=None):
    return {
        "choices": [
            {
                "finish_reason": "tool_calls",
                "message": {
                    "content": None,
                    "tool_calls": [
                        {
                            "type": "function",
                            "function": {
                                "name": name,
                                "arguments": json.dumps(
                                    args if args is not None else {"scope": "full", "align": False}
                                ),
                            },
                        }
                    ],
                },
            }
        ],
        "usage": {"prompt_tokens": 420, "completion_tokens": 31},
    }


@pytest.mark.parametrize(
    ("result", "status"),
    [
        (reply(), 200),
        (reply("decline", {}), 422),
        (reply("detect"), 502),
        (reply("wrong"), 502),
        (reply(args={"scope": "full", "align": 0}), 502),
        (reply(args={"scope": "full", "align": False, "code": "x"}), 502),
        ({"choices": []}, 502),
    ],
)
def test_sdk_contract_and_private_fields(tmp_path, result, status):
    calls = []

    def send(req):
        calls.append(req)
        return httpx.Response(200, json=result)

    with serve(cfg(tmp_path), send) as client:
        res = client.post("/api/v1/plan", json=cloud_body())
        assert len(calls) == 1
        req = calls[0]
        assert str(req.url) == CLOUD and req.headers["authorization"] == "Bearer " + KEY
        data = json.loads(req.content)
        assert data["messages"][1]["content"] == cloud_body()["approval"]["intent"]
        assert not data["enable_thinking"] and not data["parallel_tool_calls"]
        assert [t["function"]["name"] for t in data["tools"]] == ["report", "decline"]
        assert "8.5" not in str(data) and "0.32" not in str(data) and "curves" not in str(data)
        assert res.status_code == status and KEY not in res.text
        if status == 200:
            assert res.json()["plan"] == {
                **PLAN,
                "scope": "full",
                "align": False,
                "minProminencePct": 8.5,
                "minDistance": 0.32,
            }
            assert json.loads(res.headers["x-analysis-receipt"])["usage"] == {"input": 420, "output": 31}


def test_cloud_failures_stay_on_selected_route_and_use_bounded_budget(tmp_path):
    for code, expected, count in [
        (401, 503, 1),
        (302, 502, 1),
        (429, 429, 2),
        (504, 502, 1),
        (500, 502, 1),
    ]:
        calls = []

        def send(req, code=code, calls=calls):
            calls.append(req)
            return httpx.Response(
                code, headers={"Location": "https://other.example", "Retry-After": "0"}, text=KEY
            )

        with serve(cfg(tmp_path), send) as client:
            res = client.post("/api/v1/plan", json=cloud_body())
            assert res.status_code == expected and KEY not in res.text and len(calls) == count
            assert all(str(c.url) == CLOUD for c in calls)
    with serve(
        replace(cfg(tmp_path), max_model_tokens=100), lambda _: httpx.Response(200, json=reply())
    ) as client:
        assert client.post("/api/v1/plan", json=cloud_body()).status_code == 429


def test_explicit_local_fallback_and_gguf_check(tmp_path):
    for remote in [True, False]:
        calls = []

        def send(req, calls=calls, remote=remote):
            calls.append(req)
            if req.url.path.endswith("show"):
                d = {"format": "gguf"}
                if remote:
                    d["remote_host"] = "untrusted"
                return httpx.Response(200, json={"details": d})
            return httpx.Response(200, json={"done": True, "message": {"content": '{"skill":"report"}'}})

        with serve(replace(cfg(tmp_path), cloud_enabled=False), send) as client:
            msg = {"instruction": "把各条曲线全部跑一遍积分，最后汇总", "mode": "smart"}
            response = client.post("/api/v1/plan", json=msg)
            assert response.json()["recommend"] == "auto" and not calls
            answer = client.post("/api/v1/plan", json={**msg, "mode": "auto"})
            assert answer.status_code == (503 if remote else 200)
            assert len(calls) == (1 if remote else 2)
            assert all(c.url.host == "127.0.0.1" and "authorization" not in c.headers for c in calls)
