"""Decision and quantitation require separate authorities."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Event

import httpx
from test_api import cfg, serve
from test_tasks import BODY, PATH, wait

from app.decisions import LABELS


def choice(action):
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
                                "function": {
                                    "name": "choose_next",
                                    "arguments": json.dumps({"action": LABELS[action]}),
                                },
                            }
                        ]
                    },
                }
            ],
            "usage": {"prompt_tokens": 120, "completion_tokens": 10},
        },
    )


def submit(client, policy="cloud", cadence="branch"):
    response = client.post(PATH, json={**BODY, "policy": policy, "cadence": cadence})
    assert response.status_code == 202, response.text
    return PATH + "/" + response.json()["id"]


def allow(turn):
    return {
        "decisionId": turn["id"],
        "command": "ask",
        "host": "tools.example",
        "model": "qwen3.8-flash",
        "preview": turn["preview"],
    }


def test_cloud_turn_is_explicit_recoverable_and_separate_from_change(tmp_path):
    requests = []

    def send(req):
        requests.append(json.loads(req.content))
        return choice("expand_scope")

    settings = cfg(tmp_path)
    with serve(settings, send, tasks=True) as client:
        url = submit(client)
        before = wait(client, url, "waiting")
        assert before["policy"] == "cloud" and not before["proposal"] and not requests
        assert before["snapshots"][0]["measurement"]["rows"][0]["totalArea"] == 4
        ticket = before["turn"]
        assert ticket["feedback"]["findings"] == ["truncated"]
        assert client.post(PATH, json=BODY).status_code == 409
        auth = allow(ticket)
        for bad in [{"preview": "forged"}, {"host": "fake.invalid"}, {"model": "other"}, {"preview": None}]:
            assert client.post(url + "/consult", json={**auth, **bad}).status_code == 403
        assert client.post(url + "/consult", json={**auth, "action": "finish"}).status_code == 400
        assert (
            client.post(
                url + "/decisions", json={"decisionId": ticket["id"], "action": "approve"}
            ).status_code
            == 409
        )
        assert not requests
    with serve(settings, send, tasks=True) as client:
        assert client.post(url + "/consult", json=auth).status_code == 200
        assert client.post(url + "/consult", json=auth).status_code == 200
        next_task = wait(client, url, "waiting")
        assert len(requests) == 1 and requests[0]["messages"][1]["content"] == ticket["preview"]
        assert not next_task["turn"] and next_task["proposal"]["kind"] == "expand_scope"
        assert next_task["replans"] == 0 and len(next_task["snapshots"]) == 1
        assert next_task["choices"][0]["action"] == "expand_scope"
        assert next_task["choices"][0]["usage"] == {"input": 120, "output": 10}
        decision = {"decisionId": next_task["proposal"]["id"], "action": "approve"}
        assert client.post(url + "/decisions", json=decision).status_code == 200
        final = wait(client, url, "succeeded")
        assert len(final["snapshots"]) == 2 and final["replans"] == 1 and len(requests) == 1
        assert final["policy"] == "cloud"
        assert final["snapshots"][1]["measurement"]["rows"][0]["totalArea"] == 10


def test_model_and_browser_never_approve_their_own_parameter_change(tmp_path):
    with serve(cfg(tmp_path), lambda _: choice("expand_scope"), tasks=True) as client:
        url = submit(client)
        t = wait(client, url, "waiting")
        client.post(url + "/consult", json=allow(t["turn"]))
        updated = wait(client, url, "waiting")
        d = {"decisionId": updated["proposal"]["id"], "action": "keep"}
        client.post(url + "/decisions", json=d)
        final = wait(client, url, "review")
        assert len(final["snapshots"]) == 1 and final["replans"] == 0


def test_skip_is_a_decline_without_model_calls(tmp_path):
    with serve(cfg(tmp_path), tasks=True) as client:
        url = submit(client)
        ticket = wait(client, url, "waiting")["turn"]
        skip = {"decisionId": ticket["id"], "command": "stop"}
        assert client.post(url + "/consult", json=skip).status_code == 200
        task = wait(client, url, "review")
        assert task["choices"][0]["problem"] == "declined" and not task["choices"][0]["requested"]
        assert client.post(url + "/consult", json=allow(ticket)).status_code == 409


def test_duplicate_reservation_and_cancellation_ignore_late_reply(tmp_path):
    started = Event()
    finish = Event()
    posts = []

    def send(req):
        posts.append(req)
        started.set()
        finish.wait(5)
        return choice("expand_scope")

    with serve(cfg(tmp_path), send, tasks=True) as client, ThreadPoolExecutor(max_workers=1) as executor:
        url = submit(client)
        auth = allow(wait(client, url, "waiting")["turn"])
        ongoing = executor.submit(client.post, url + "/consult", json=auth)
        assert started.wait(3)
        assert client.post(url + "/consult", json=auth).status_code == 409
        assert client.get(url).json()["consulting"]
        assert client.post(url + "/cancel", json={}).status_code == 200
        finish.set()
        assert ongoing.result().status_code == 409
        assert len(posts) == 1 and wait(client, url, "cancelled")["choices"] == []


def test_local_automatic_selection_remains_on_loopback(tmp_path):
    calls = []

    def send(req):
        assert req.url.host == "127.0.0.1" and "authorization" not in req.headers
        if req.url.path == "/api/show":
            return httpx.Response(200, json={"details": {"format": "gguf"}})
        calls.append(req)
        return httpx.Response(
            200,
            json={
                "done": True,
                "message": {"content": json.dumps({"action": LABELS["expand_scope"]})},
                "prompt_eval_count": 78,
                "eval_count": 9,
            },
        )

    with serve(cfg(tmp_path), send, tasks=True) as client:
        url = submit(client, "ollama")
        task = wait(client, url, "waiting")
        assert task["proposal"]["kind"] == "expand_scope"
        assert task["turn"] is None and len(calls) == 1
        assert task["choices"][0]["model"] == "qwen2.5:1.5b"
        assert client.post(url + "/cancel", json={}).status_code == 200


def test_unsupported_or_unconfigured_strategy_cannot_change_provider(tmp_path):
    with serve(replace(cfg(tmp_path), ollama="", cloud_enabled=False), tasks=True) as client:
        for policy in ["ollama", "cloud"]:
            assert client.post(PATH, json={**BODY, "policy": policy}).status_code == 503
        assert client.post(PATH, json={**BODY, "cadence": "step"}).status_code == 400
        assert client.post(PATH, json={**BODY, "policy": "command"}).status_code == 400
        url = submit(client, "deterministic")
        task = wait(client, url, "waiting")
        assert task["proposal"] and not task["turn"] and not task["choices"]
