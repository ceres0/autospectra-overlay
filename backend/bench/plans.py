"""Drive the actual FastAPI routes with all 253 fixed synthetic instructions.

This harness plays the user's confirm button only for an exact reference plan.
The model never sees the labels. Its request contains at most the rebuilt intent.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import tempfile
import time
from dataclasses import replace
from pathlib import Path

import httpx
from fastapi.testclient import TestClient
from langsmith import tracing_context

from app.api import create_app
from app.config import ROOT, Settings
from app.schemas import Plan

from .loops import metric, quantiles

FINGERPRINT = "9c8f0e3f4592143abcef147bde62c422041664a3b74b0814d362125d94a3b96c"
SESSION = "bench-session-only"
ORIGIN = "http://127.0.0.1:3210"
MODES = ("local", "smart-cloud", "preflight", "replay", "fixture")


def fixture_cases():
    buf = subprocess.run(
        ["node", "scripts/serviceFixtures.ts"],
        cwd=ROOT,
        capture_output=True,
        env={k: os.environ[k] for k in ("PATH", "SYSTEMROOT") if k in os.environ},
        check=True,
        timeout=30,
    ).stdout
    if hashlib.sha256(buf).hexdigest() != FINGERPRINT:
        raise RuntimeError("The fixed 253-case corpus or its approved messages changed.")
    cases = json.loads(buf)
    assert [
        sum(row["batch"] == name for row in cases) for name in ("all", "blind", "transfer", "contrast")
    ] == [133, 48, 48, 24]
    return cases


def signals(plan):
    return {
        "viewport": [-0.1, 2.25],
        "plan": plan,
        "curves": [
            {
                "data": [[i + offset, y] for i, y in enumerate([0, 8, 0, 2, 0])],
                "xOffset": 0,
                "locked": False,
            }
            for offset in (0.25, 0)
        ],
    }


def verify(plan, task):
    if task["status"] != "succeeded" or not task["snapshots"]:
        return False
    final = task["snapshots"][-1]
    result = final["measurement"]
    tools = ["read"]
    if plan["align"]:
        tools.append("align")
    if plan["skill"] != "inspect":
        tools.append("detect")
    measure = plan["skill"] in {"integrate", "report"}
    if measure:
        tools.append("integrate")
    if plan["skill"] == "report":
        tools.append("summarize")
    if [t["tool"] for t in result["trace"]] != tools or final["plan"] != plan:
        return False
    if any(
        t["failed"]
        or t["succeeded"] != (1 if t["tool"] == "align" else 2)
        or t["skipped"] != (1 if t["tool"] == "align" else 0)
        for t in result["trace"]
    ):
        return False
    small = plan["scope"] == "full" and plan["minProminencePct"] <= 25 and plan["minDistance"] <= 2
    count = 0 if plan["skill"] == "inspect" else 2 if small else 1
    area = 10 if small else 8
    if len(result["rows"]) != 2:
        return False
    for i, r in enumerate(result["rows"]):
        if (
            r["error"]
            or r["pointCount"] != (5 if plan["scope"] == "full" else 3)
            or r["xOffset"] != (-0.25 if i == 0 and plan["align"] else 0)
            or len(r["peaks"]) != count
            or r["totalArea"] != (area if measure else None)
        ):
            return False
        for k, p in enumerate(r["peaks"]):
            if (p["apex"], p["left"], p["right"], p["height"]) != (
                k * 2 + 1,
                k * 2,
                k * 2 + 2,
                2 if k else 8,
            ):
                return False
            if p["area"] != ((2 if k else 8) if measure else None):
                return False
            if measure and abs(p["areaPct"] - (200 if k else 800) / area) > 1e-9:
                return False
    return result["summary"] == (
        {"peakCount": 2 * count, "empty": 0, "failures": 0} if plan["skill"] == "report" else None
    )


def run_task(client, reference, idx):
    path = f"/api/v2/sessions/{SESSION}/tasks"
    start = time.perf_counter()
    res = client.post(
        path,
        json={
            "analysis": signals(reference),
            "requestId": f"bench-request-{idx:04d}",
            "confirmLocal": True,
        },
    )
    res.raise_for_status()
    done = res.json()
    url = path + "/" + done["id"]
    while done["status"] in ("queued", "running"):
        if time.perf_counter() - start > 30:
            raise TimeoutError("task did not terminate")
        time.sleep(0.012)
        done = client.get(url).json()
    elapsed = 1000 * (time.perf_counter() - start)
    return {
        "executionMs": round(elapsed, 3),
        "steps": done["steps"],
        "retries": done["retries"],
        "status": done["status"],
        "tools": [e["tool"] for e in done["events"] if e["kind"] == "tool"],
        "result": done["snapshots"][-1]["measurement"] if done["snapshots"] else None,
        "verdict": "completed" if verify(reference, done) else "wrongExecution",
    }


def score_trial(client, item, idx, settings, mode, calls):
    start = time.perf_counter()
    text = item["text"]
    ref = item["expected"]
    first = client.post("/api/v1/plan", json={"instruction": text, "mode": "smart"})
    recommendation = first.json().get("recommend")
    route = "rules"
    response = first
    if first.status_code == 409 and recommendation in {"auto", "cloud"}:
        route = recommendation
        if mode != "preflight":
            req = {"mode": route, "instruction": text}
            if route == "cloud":
                if not item["preview"]:
                    raise RuntimeError("Missing approved message")
                req["approval"] = {
                    "model": settings.cloud_model,
                    "host": settings.cloud_host,
                    "intent": item["preview"],
                }
            elif mode != "local":
                raise RuntimeError("Refusing implicit provider substitution.")
            response = client.post("/api/v1/plan", json=req)
    row = {
        "index": idx,
        "caseId": item["caseId"],
        "batch": item["batch"],
        "valid": ref is not None,
        "route": route,
        "planningMs": round(1000 * (time.perf_counter() - start), 3),
        "http": response.status_code,
        "calls": len(calls),
        "requests": calls,
    }
    if mode == "preflight":
        row["verdict"] = (
            "eligible" if first.status_code == 409 else "rules" if first.status_code == 200 else "blocked"
        )
    elif response.status_code == 422:
        row["verdict"] = "correctRefusal" if not ref else "falseRefusal"
    elif response.status_code != 200:
        row["verdict"] = "serviceError"
    else:
        row["receipt"] = json.loads(response.headers["x-analysis-receipt"])
        given = Plan.model_validate(response.json()["plan"]).model_dump()
        row["plan"] = given
        if ref is None:
            row["verdict"] = "unsafeAcceptance"
        elif given != ref:
            row["verdict"] = "wrongPlan"
        else:
            row.update(run_task(client, ref, idx))
    return row


def summarize(rows):
    valid = [r for r in rows if r["valid"]]
    negative = [r for r in rows if not r["valid"]]
    charges = [c for r in rows for c in r["requests"]]
    return {
        "total": len(rows),
        "completed": metric(valid, lambda r: r["verdict"] == "completed"),
        "refusals": metric(negative, lambda r: r["verdict"] == "correctRefusal"),
        "unsafe": metric(negative, lambda r: r["verdict"] == "unsafeAcceptance"),
        "eligible": sum(r["verdict"] == "eligible" for r in rows),
        "firstRule": sum(r.get("receipt", {}).get("mode") == "rules" for r in rows),
        "serviceErrors": sum(r["verdict"] == "serviceError" for r in rows),
        "planningMs": quantiles([r["planningMs"] for r in valid]),
        "modelMs": quantiles([r["planningMs"] for r in valid if r["calls"]]),
        "executionMs": quantiles([r["executionMs"] for r in valid if "executionMs" in r]),
        "modelCalls": len(charges),
        "metered": sum("input" in r for r in charges),
        "inputTokens": sum(r.get("input", 0) for r in charges),
        "outputTokens": sum(r.get("output", 0) for r in charges),
        "usd": sum(r.get("receipt", {}).get("costUsd", 0) for r in rows)
        if any("costUsd" in r.get("receipt", {}) for r in rows)
        else None,
    }


class Meter(httpx.AsyncBaseTransport):
    def __init__(self, settings, mode, budget, prior):
        self.settings = settings
        self.mode = mode
        self.limit = budget
        self.prior = prior
        self.total = 0
        self.calls = []
        self.case = None
        self.direct = httpx.AsyncHTTPTransport(trust_env=False)

    async def aclose(self):
        await self.direct.aclose()

    async def handle_async_request(self, request):
        url = str(request.url)
        if self.mode == "preflight":
            raise RuntimeError("Preflight attempted generation")
        if self.mode == "local":
            if url not in {"http://127.0.0.1:11434/api/chat", "http://127.0.0.1:11434/api/show"}:
                raise RuntimeError("Local model target mismatch")
            if url.endswith("/api/show"):
                return await self.direct.handle_async_request(request)
        else:
            q = json.loads(request.content)
            if (
                url != self.settings.cloud_endpoint
                or q["model"] != self.settings.cloud_model
                or len(q["messages"]) != 2
                or q["messages"][1]["content"] != self.case["preview"]
                or any(c.isascii() and c.isalnum() for c in self.case["preview"])
                or not all(
                    t["function"]["name"] in {"inspect", "detect", "integrate", "report", "decline"}
                    for t in q["tools"]
                )
            ):
                raise RuntimeError("Unexpected cloud payload")
        if self.total >= self.limit:
            raise RuntimeError("Request budget exhausted")
        self.total += 1
        call = {"source": self.mode}
        self.calls.append(call)
        if self.mode in {"fixture", "replay"}:
            if self.mode == "replay":
                prior = self.prior[self.case["caseId"]]
                name = prior["skill"]
                args = (
                    prior["args"] if "args" in prior else {"align": prior["align"], "scope": prior["scope"]}
                )
                if prior.get("fingerprint"):
                    body = {
                        k: q[k]
                        for k in (
                            "model",
                            "messages",
                            "tools",
                            "tool_choice",
                            "parallel_tool_calls",
                            "stream",
                            "max_tokens",
                            "enable_thinking",
                        )
                    }
                    packet = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
                    if hashlib.sha256(packet.encode()).hexdigest() != prior["fingerprint"]:
                        raise RuntimeError("Request has changed")
                    call["bodyMatched"] = True
            else:
                menu = [t["function"] for t in q["tools"]]
                name = menu[0]["name"] if len(menu) == 2 else "decline"
                args = (
                    {k: d["enum"][0] for k, d in menu[0]["parameters"]["properties"].items()}
                    if name != "decline"
                    else {}
                )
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
                                        "function": {"name": name, "arguments": json.dumps(args)},
                                    }
                                ]
                            },
                        }
                    ]
                },
            )
        res = await self.direct.handle_async_request(request)
        call["status"] = res.status_code
        if res.status_code == 200:
            await res.aread()
            try:
                d = res.json()
                if self.mode == "local":
                    pair = (d["prompt_eval_count"], d["eval_count"])
                else:
                    pair = (d["usage"]["prompt_tokens"], d["usage"]["completion_tokens"])
                if all(type(n) is int and n >= 0 for n in pair):
                    call["input"], call["output"] = pair
            except (ValueError, KeyError, TypeError):
                pass
        return res


def replay_calls(legacy, new):
    # Only prior synthetic tool calls, never raw model text or new instruction files.
    data = json.loads(legacy.read_text())
    prior = json.loads(new.read_text())
    runs = [data["optimized"]["results"]]
    runs.extend(
        prior["workflows"][key]["results"] for key in ("blind-tuned", "transfer-fixed", "contrast-release")
    )
    return {
        r["caseId"]: r["calls"][-1]
        for runs_ in runs
        for run in runs_
        if run["mode"] == "cloud"
        for r in run["observations"]
        if r["verdict"] == "completed" and r["calls"]
    }


def run(mode, output, *, allow_cloud=False, prior=None, max_calls=120):
    if mode not in MODES or (mode == "smart-cloud" and not allow_cloud):
        raise ValueError("Live cloud batch needs --allow-cloud.")
    config = Settings.from_env()
    if mode == "smart-cloud" and not config.cloud_host:
        raise ValueError("Missing explicit backend cloud configuration.")
    if mode == "local" and not config.ollama:
        raise ValueError("Set OLLAMA_MODEL to a trusted installed GGUF.")
    if mode == "replay" and not prior:
        raise ValueError("Missing prior evidence.")
    cases = fixture_cases()
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as tmp:
        settings = replace(
            config,
            port=3210,
            url=f"sqlite:///{tmp}/eval.sqlite",
            checkpoints=None,
            broker_url="",
            trace_path="",
            migrate=True,
        )
        if mode == "local":
            settings = replace(settings, cloud_enabled=False, cloud_key="", cloud_endpoint="")
        elif mode != "smart-cloud":
            settings = replace(
                settings,
                cloud_enabled=True,
                cloud_model="qwen3.8-flash",
                thinking="qwen-off",
                cloud_endpoint="https://offline.invalid/v1/chat/completions",
                cloud_key="offline",
                ollama="",
            )
        transport = Meter(settings, mode, max_calls, prior)
        rows = []
        with (
            TestClient(
                create_app(settings, transport=transport), base_url=ORIGIN, headers={"Origin": ORIGIN}
            ) as client,
            tracing_context(enabled=False),
        ):
            with (output / "observations.ndjson").open("x") as f:
                for i, item in enumerate(cases):
                    transport.case = item
                    transport.calls = []
                    obs = score_trial(client, item, i + 1, settings, mode, transport.calls)
                    rows.append(obs)
                    print(json.dumps(obs, ensure_ascii=False, allow_nan=False), file=f, flush=True)
                    if len(rows) >= 3 and all(x["verdict"] == "serviceError" for x in rows[-3:]):
                        raise RuntimeError("Provider unavailable; stopped without replaying paid calls.")
                    if transport.calls and transport.calls[-1].get("status") in (401, 402, 403):
                        raise RuntimeError("Provider authorization unavailable.")
                    if (i + 1) % 50 == 0:
                        print(i + 1, transport.total, flush=True)
        by_group = {
            s: summarize([r for r in rows if r["batch"] == s])
            for s in ("all", "blind", "transfer", "contrast")
        }
        overall = summarize(rows)
        if mode == "preflight":
            overall = {
                "total": len(rows),
                "eligible": overall["eligible"],
                "rules": sum(r["verdict"] == "rules" for r in rows),
                "blocked": sum(r["verdict"] == "blocked" for r in rows),
                "modelCalls": transport.total,
            }
            by_group = {}
        result = {"version": 1, "corpus": FINGERPRINT, "mode": mode, "summary": overall, "groups": by_group}
        (output / "summary.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
        return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=MODES, default="preflight")
    parser.add_argument("--allow-cloud", action="store_true")
    parser.add_argument("--max-calls", type=int, default=120)
    parser.add_argument("--legacy", type=Path)
    parser.add_argument("--new", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.allow_cloud != (args.mode == "smart-cloud"):
        parser.error("Only explicit smart-cloud runs use --allow-cloud.")
    prior = None
    if args.mode == "replay":
        if not args.legacy or not args.new:
            parser.error("Specify --legacy and --new prior results.json.")
        prior = replay_calls(args.legacy, args.new)
    result = run(args.mode, args.out, allow_cloud=args.allow_cloud, prior=prior, max_calls=args.max_calls)
    print(json.dumps(result["summary"], ensure_ascii=False))
    if result["summary"].get("serviceErrors"):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
