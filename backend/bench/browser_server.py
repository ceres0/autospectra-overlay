"""Local E2E fixture. Never load live provider configuration or write a real user's methods."""

import json
import tempfile

import httpx
import uvicorn

from app.api import create_app
from app.config import Settings
from app.decisions import LABELS


def reply(request: httpx.Request):
    body = json.loads(request.content)
    if request.url.host == "127.0.0.1":
        if request.url.path == "/api/show":
            return httpx.Response(200, json={"details": {"format": "gguf"}})
        if "action" in body["format"]["properties"]:
            return httpx.Response(
                200,
                json={
                    "done": True,
                    "message": {"content": json.dumps({"action": LABELS["lower_threshold"]})},
                    "prompt_eval_count": 123,
                    "eval_count": 8,
                },
            )
        return httpx.Response(200, json={"done": True, "message": {"content": '{"skill":"report"}'}})
    assert request.url.host == "tools.example"
    assert "private" not in str(body).lower()
    assert not any(ch.isdigit() for ch in body["messages"][1]["content"])
    if body["tools"][0]["function"]["name"] == "choose_next":
        msg = body["messages"][1]["content"]
        decision = "lower_threshold" if "候选峰" in msg else "detect"
        if "已完成：读取、检测峰" in msg and "候选峰" not in msg:
            decision = "integrate"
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
                                        "arguments": json.dumps({"action": LABELS[decision]}),
                                    },
                                }
                            ]
                        },
                    }
                ],
                "usage": {"prompt_tokens": 235, "completion_tokens": 9},
            },
        )
    if "概况" in body["messages"][1]["content"]:
        return httpx.Response(503, json={"error": "test failure"})
    return httpx.Response(
        200,
        json={
            "choices": [
                {
                    "finish_reason": "tool_calls",
                    "message": {
                        "content": None,
                        "tool_calls": [
                            {
                                "type": "function",
                                "function": {
                                    "name": "report",
                                    "arguments": '{"scope":"full","align":false}',
                                },
                            }
                        ],
                    },
                }
            ],
            "usage": {"prompt_tokens": 100, "completion_tokens": 24},
        },
    )


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as d:
        config = Settings(
            port=5182,
            url=f"sqlite:///{d}/test.sqlite",
            ollama="mock:local",
            cloud_enabled=True,
            cloud_endpoint="https://tools.example/v1/chat/completions",
            cloud_key="mock-only-test",
            thinking="qwen-off",
        )
        uvicorn.run(
            create_app(config, transport=httpx.MockTransport(reply)),
            host="127.0.0.1",
            port=config.port,
            proxy_headers=False,
            access_log=False,
        )
