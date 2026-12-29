"""Loopback intent compiler and model clients. A plan never receives a task or its observations."""

from __future__ import annotations

import asyncio
import json
import math
import os
import re
import time
from typing import Literal

import httpx
import openai
from pydantic import Field, ValidationError

from .config import Settings
from .schemas import Plan, Planned, PlanRequest, Receipt, Scope, Skill, Strict, Usage


class Problem(Exception):
    def __init__(self, status: int, message: str, recommend: str | None = None):
        self.status = status
        self.message = message
        self.recommend = recommend
        super().__init__(message)


class Parameters(Strict):
    minProminencePct: float = Field(ge=0, le=100)
    minDistance: float = Field(ge=0)


class Constraints(Strict):
    permitted: list[Skill] = Field(min_length=1, max_length=4)
    scope: Scope
    align: bool
    settings: Parameters

    def bind(self, skill: Skill) -> Plan:
        return Plan(skill=skill, scope=self.scope, align=self.align, **self.settings.model_dump())

    def verify(self, plan: Plan):
        if plan.skill not in self.permitted or self.bind(plan.skill) != plan:
            raise Problem(502, "模型返回与指令不符，请修改指令或手动设置。")


class LocalSpec(Strict):
    prompt: str
    format: dict
    limit: Literal[32, 256]


class CloudSpec(Strict):
    system: str
    tools: list[dict]


class Prepared(Strict):
    constraints: Constraints
    direct: Plan | None = None
    intent: str | None = None
    local: LocalSpec | None = None
    cloud: CloudSpec | None = None


class IntentCompiler:
    """One serialized line per request. A cancelled read discards the entire pipe."""

    def __init__(self, config: Settings):
        self.path = config.root / "server" / "intentBridge.ts"
        self.proc: asyncio.subprocess.Process | None = None
        self.lock = asyncio.Lock()

    async def close(self):
        p, self.proc = self.proc, None
        if p and p.returncode is None:
            try:
                p.kill()
            except ProcessLookupError:
                pass
            await p.wait()

    async def prepare(self, req: PlanRequest, previous: str | None = None) -> Prepared:
        async with self.lock:
            try:
                async with asyncio.timeout(8):
                    if self.proc is None or self.proc.returncode is not None:
                        self.proc = await asyncio.create_subprocess_exec(
                            "node",
                            str(self.path),
                            stdin=asyncio.subprocess.PIPE,
                            stdout=asyncio.subprocess.PIPE,
                            stderr=asyncio.subprocess.DEVNULL,
                            env={k: os.environ[k] for k in ("PATH", "SYSTEMROOT") if k in os.environ},
                        )
                    p = self.proc
                    assert p.stdin and p.stdout
                    line = json.dumps(
                        {"instruction": req.instruction, "mode": req.mode, "previous": previous}
                    )
                    p.stdin.write(line.encode("ascii") + b"\n")
                    await p.stdin.drain()
                    data = json.loads(await p.stdout.readline())
                if "error" in data:
                    raise Problem(data["status"], data["error"])
                return Prepared.model_validate(data)
            except Problem:
                raise
            except asyncio.CancelledError:
                await self.close()
                raise
            except (OSError, ValueError, TimeoutError, RuntimeError) as exc:
                await self.close()
                raise Problem(503, "本机语义检查不可用，请检查 Node.js 版本或使用手动分析。") from exc


def invalid():
    return Problem(502, "模型返回的工具或参数无效，未载入新计划。")


def declined():
    return Problem(422, "无法满足全部条件，请明确分析目标和范围。")


def usage(data: dict, a: str, b: str) -> Usage | None:
    try:
        return Usage(input=data.get(a), output=data.get(b))
    except ValidationError:
        return None


def decode_call(data: dict, c: Constraints) -> Plan:
    try:
        [choice] = data["choices"]
        message = choice["message"]
        [tool] = message["tool_calls"]
        if (
            choice["finish_reason"] != "tool_calls"
            or message.get("content")
            or message.get("refusal")
            or tool["type"] != "function"
        ):
            raise invalid()
        name, raw = tool["function"]["name"], tool["function"]["arguments"]
        if not isinstance(raw, str) or len(raw) > 512:
            raise invalid()
        args = json.loads(raw)
        if name == "decline" and args == {}:
            raise declined()
        if name not in c.permitted or not isinstance(args, dict) or set(args) != {"scope", "align"}:
            raise invalid()
        if args["scope"] != c.scope or args["align"] is not c.align:
            raise invalid()
        return c.bind(name)
    except (KeyError, TypeError, AttributeError, ValueError) as exc:
        raise invalid() from exc


def decode_local(data: dict, c: Constraints, selection: bool) -> Plan:
    try:
        if data.get("done") is not True or data.get("done_reason") == "length":
            raise invalid()
        decoded = json.loads(data["message"]["content"])
        if not isinstance(decoded, dict):
            raise invalid()
        if selection:
            if set(decoded) != {"skill"}:
                raise invalid()
            if decoded["skill"] == "decline":
                raise declined()
            return c.bind(decoded["skill"])
        if decoded.get("supported") is False:
            raise declined()
        if decoded.pop("supported", None) is not True:
            raise invalid()
        return Plan.model_validate(decoded)
    except (ValueError, TypeError, KeyError, AttributeError) as exc:
        raise invalid() from exc


async def read_json(stream, limit: int = 65536) -> dict:
    body = bytearray()
    async for block in stream:
        if len(body) + len(block) > limit:
            raise invalid()
        body.extend(block)
    data = json.loads(body)
    if not isinstance(data, dict):
        raise invalid()
    return data


class Planner:
    def __init__(self, config: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.config = config
        self.compiler = IntentCompiler(config)
        self.http = httpx.AsyncClient(
            trust_env=False, follow_redirects=False, transport=transport, timeout=90
        )
        self.busy = {"cloud": asyncio.Lock(), "ollama": asyncio.Lock()}
        self.sdk = None
        if config.cloud_host:
            self.sdk = openai.AsyncOpenAI(
                api_key=config.cloud_key,
                base_url=config.cloud_endpoint.removesuffix("/chat/completions"),
                http_client=self.http,
                max_retries=0,
                timeout=30,
            )

    async def close(self):
        await self.compiler.close()
        await self.http.aclose()

    def limit(self, tokens: Usage | None):
        if tokens and tokens.input + tokens.output > self.config.max_model_tokens:
            raise Problem(429, "已达到规划用量上限，请缩短指令或使用规则。")

    async def local(self, req: PlanRequest, prepared: Prepared):
        model = self.config.ollama
        if (
            not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,127}(?::[a-z0-9][a-z0-9._-]{0,127})?", model, re.I)
            or "cloud" in model.lower()
        ):
            raise Problem(503, "本机模型未配置，仍可使用规则或手动分析。")

        async def call(endpoint: str, extra: dict):
            async with self.http.stream(
                "POST", f"http://127.0.0.1:11434/api/{endpoint}", json={"model": model, **extra}
            ) as response:
                if response.status_code != 200:
                    raise Problem(502, "请检查本机 Ollama 服务及模型。")
                return await read_json(response.aiter_bytes(), 4_194_304 if endpoint == "show" else 65536)

        meta = await call("show", {})
        details = meta.get("details")
        if (
            not isinstance(details, dict)
            or details.get("format") != "gguf"
            or any(
                str(k).lower().startswith("remote")
                for d in [meta, details, meta.get("model_info")]
                if isinstance(d, dict)
                for k in d
            )
        ):
            raise Problem(503, "无法确认本机 GGUF 模型，已拦截。")
        selection = req.mode == "auto"
        combined = None
        c = prepared.constraints
        for attempt in range(1, min(2, self.config.max_model_calls) + 1):
            spec = prepared.local
            if not spec:
                raise invalid()
            data = await call(
                "chat",
                {
                    "stream": False,
                    "think": False,
                    "format": spec.format,
                    "options": {
                        "temperature": 0,
                        "num_predict": min(spec.limit, self.config.max_model_tokens),
                    },
                    "messages": [
                        {"role": "system", "content": spec.prompt},
                        {"role": "user", "content": req.instruction},
                    ],
                },
            )
            plan = decode_local(data, c, selection)
            tokens = usage(data, "prompt_eval_count", "eval_count")
            if attempt == 1:
                combined = tokens
            elif tokens and combined:
                combined = Usage(
                    input=combined.input + tokens.input, output=combined.output + tokens.output
                )
            else:
                combined = None
            self.limit(combined)
            if not selection or plan.skill in c.permitted:
                return plan, attempt, combined
            if attempt < min(2, self.config.max_model_calls):
                prepared = await self.compiler.prepare(req, plan.skill)
        raise invalid()

    async def cloud(self, prepared: Prepared):
        spec = prepared.cloud
        if not self.sdk or not spec or not prepared.intent:
            raise Problem(503, "未启用可用云端，请选择本机或手动分析。", "auto")
        options = {
            "qwen-off": {"enable_thinking": False},
            "deepseek-off": {"thinking": {"type": "disabled"}},
        }
        for attempt in range(1, min(2, self.config.max_model_calls) + 1):
            try:
                # Stream the HTTP envelope to cap bytes before parsing; completion itself is non-streaming.
                async with self.sdk.chat.completions.with_streaming_response.create(
                    model=self.config.cloud_model,
                    messages=[
                        {"role": "system", "content": spec.system},
                        {"role": "user", "content": prepared.intent},
                    ],
                    tools=spec.tools,
                    tool_choice="required",
                    parallel_tool_calls=False,
                    stream=False,
                    max_tokens=min(256, self.config.max_model_tokens),
                    extra_body=options.get(self.config.thinking, {}),
                ) as response:
                    data = await read_json(response.iter_bytes())
                plan = decode_call(data, prepared.constraints)
                meter = data.get("usage")
                tokens = (
                    usage(meter, "prompt_tokens", "completion_tokens") if isinstance(meter, dict) else None
                )
                self.limit(tokens)
                return plan, attempt, tokens
            except openai.APIStatusError as exc:
                wait = exc.response.headers.get("Retry-After")
                if exc.status_code == 429:
                    if attempt < min(2, self.config.max_model_calls) and wait in {"0", "1", "2"}:
                        await asyncio.sleep(int(wait))
                        continue
                    raise Problem(429, "云端限流，请稍后重试或明确选择本机。", "auto") from None
                if exc.status_code in {401, 403}:
                    raise Problem(503, "云端授权失败，请选择本机或核对配置。", "auto") from None
                raise Problem(502, "云端暂不可用，可改用本机自动。", "auto") from None
        raise invalid()

    async def plan(self, req: PlanRequest) -> tuple[Planned, Receipt]:
        start = time.perf_counter()
        if not req.instruction.strip():
            raise Problem(400, "请输入分析指令。")
        p = await self.compiler.prepare(req)
        service = "cloud" if req.mode == "cloud" else "ollama"
        tokens = None
        attempts = 0
        if req.mode in {"rules", "auto", "smart"} and p.direct:
            service, plan = "rules", p.direct
        elif req.mode == "rules":
            raise declined()
        elif req.mode == "smart":
            if self.config.cloud_host and p.intent:
                raise Problem(409, "本机规则无法完整解析。请核对云端模型与外发内容后确认。", "cloud")
            if self.config.ollama:
                raise Problem(409, "云端不可用或未通过外发检查。可选择本机自动，指令仍留在本机。", "auto")
            raise Problem(409, "未启用可用模型，请选规则示例或手动填写参数。", "rules")
        else:
            if service == "cloud":
                if not self.config.cloud_host:
                    raise Problem(503, "云端未配置，请选择本机。", "auto")
                if not p.intent:
                    raise Problem(422, "外发内容未通过校验，请使用本机自动。", "auto")
                approval = req.approval
                if (
                    not approval
                    or approval.host != self.config.cloud_host
                    or approval.intent != p.intent
                    # Older v1 clients echoed only host and intent. New clients
                    # bind the displayed alias and reject a stale confirmation.
                    or ("model" in approval.model_fields_set and approval.model != self.config.cloud_model)
                ):
                    raise Problem(403, "请重新授权本次目标主机、模型和外发意图。")
            lock = self.busy[service]
            if lock.locked():
                raise Problem(429, "当前模型正在规划另一项任务，请稍后重试。")
            try:
                async with lock, asyncio.timeout(30 if service == "cloud" else 90):
                    if service == "cloud":
                        plan, attempts, tokens = await self.cloud(p)
                    else:
                        plan, attempts, tokens = await self.local(req, p)
            except (TimeoutError, httpx.TimeoutException, openai.APITimeoutError):
                raise Problem(504, "规划超时，未载入新计划。") from None
            except (httpx.HTTPError, openai.OpenAIError, ValueError, UnicodeError):
                raise Problem(502, "规划请求失败，请检查配置或改用手动分析。") from None
        p.constraints.verify(plan)
        price = self.config.price
        cost = None
        if service == "cloud" and price and tokens:
            estimate = (tokens.input * price[0] + tokens.output * price[1]) / 1_000_000
            cost = estimate if math.isfinite(estimate) else None
        return Planned(mode=req.mode, plan=plan), Receipt(
            mode=service,
            attempts=attempts,
            durationMs=round(1000 * (time.perf_counter() - start)),
            usage=tokens,
            costUsd=cost,
        )
