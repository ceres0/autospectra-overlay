"""Stateless, one-generation decision client. No access to samples, plan text or tools."""

from __future__ import annotations

import json
import math
import re
import time

import httpx
import openai
from pydantic import ValidationError

from .config import Settings
from .decisions import LABELS, Choice, Feedback, Ticket
from .preferences import ORDER
from .schemas_base import Usage

# Identical semantics and complete menu on both providers. No per-case narrowing.
PROMPT = """你是工作台调度员。阅读状态，输出且仅输出 {"action":"一个动作名"}。首要约束是不能忽略失败，第二是完成指定的测量，第三是处理异常。请精确选择菜单用词。
一、最近工具临时故障并且重试预算可用，就重试失败工具。永久故障或用尽重试预算必须失败停止。所有曲线无效时失败停止，例外是视口太窄可请求扩大。
二、部分有效时继续处理有效曲线。必需步骤按顺序为读取、要求且可用的对齐、检测峰、计算面积、汇总结果。读取概况不检测。仅找峰不计算。没有峰跳过面积。只在要求汇总时汇总，空峰表也需要汇总。不可重复已完成动作。
三、以上步骤做完才处理质量问题。低置信匹配先检查互相关匹配，可靠的备选必须申请确认。视口截断先申请扩大，无弱峰则不降低阈值。不能修订就保留结果人工复核。正常完成且没有质量问题才能成功结束。
动作示例（简写）：
检测失败，永久故障 → {"action":"失败停止"}
计算面积失败，临时故障，可重试 → {"action":"重试失败工具"}
积分，已经检测到峰 → {"action":"计算面积"}
找峰，已完成读取，无需对齐 → {"action":"检测峰"}
测量结束，峰被视口截断 → {"action":"申请扩大视口到全程"}
测量结束，存在低于阈值的候选峰 → {"action":"申请降低阈值"}
全部步骤已完成，最大峰匹配不可靠 → {"action":"检查互相关匹配"}
检查后得到可靠替代位移 → {"action":"申请切换为互相关位移"}
测量结束，没有质量问题 → {"action":"成功结束"}
测量结束，无峰且无可用候选 → {"action":"保留结果人工复核"}
部分曲线无效，工作流程已结束 → {"action":"保留结果人工复核"}
没有有效曲线，采样次序无效 → {"action":"失败停止"}
步骤失败，临时故障，重试预算可用 → {"action":"重试失败工具"}
步骤失败，临时故障，重试预算耗尽 → {"action":"失败停止"}
需要积分，刚刚读取，部分曲线可用，无需对齐 → {"action":"检测峰"}
全部读取失败 → {"action":"失败停止"}
检出部分曲线的峰，已完成汇总，还有无峰的情况 → {"action":"保留结果人工复核"}
故障类型为永久故障，重试预算有剩余 → {"action":"失败停止"}"""
BY_LABEL = {v: k for k, v in LABELS.items()}

FORMAT = {
    "type": "object",
    "additionalProperties": False,
    "required": ["action"],
    "properties": {"action": {"type": "string", "enum": list(BY_LABEL)}},
}
TOOL = {
    "type": "function",
    "function": {
        "name": "choose_next",
        "description": "选择一项下一步操作",
        "strict": True,
        "parameters": FORMAT,
    },
}
PRIORITY_PROMPT = """当前测量已结束，只决定现在应该申请哪一项修订，或保留原结果供人工复核。输出且仅输出一个 action。
锁定项绝对不允许修改。已批准的修订不可重复。申请只是建议，批准与计算由本机另行处理。
视口截断或采样太少可以申请扩大到全程，以覆盖整个峰。弱峰低于阈值可以申请降低阈值，提高灵敏度。只有可靠替代位移才能申请切换，使曲线位置可比。
用户偏好决定取舍。按实际质量反馈判断条件、否定和优先级。若明确有备选，跳过不可行或已完成的项。没有可行的偏好、用户想保留现状或语义不清时选人工复核。未指定偏好时依次考虑范围、位移、弱峰。只针对仍然存在的问题选一个动作。"""
PRIORITY_FORMAT = {
    **FORMAT,
    "properties": {"action": {"type": "string", "enum": [LABELS[k] for k in (*ORDER, "review")]}},
}
PRIORITY_TOOL = {**TOOL, "function": {**TOOL["function"], "parameters": PRIORITY_FORMAT}}
MAX_OUTPUT = 48
MAX_RESPONSE = 65536


def _unique(fields):
    result = {}
    for k, v in fields:
        if k in result:
            raise ValueError("duplicate field")
        result[k] = v
    return result


def _parse(raw):
    if not isinstance(raw, str) or len(raw) > 256:
        raise ValueError("invalid response")
    obj = json.loads(raw, object_pairs_hook=_unique)
    if (
        not isinstance(obj, dict)
        or set(obj) != {"action"}
        or not isinstance(obj["action"], str)
        or obj["action"] not in BY_LABEL
    ):
        raise ValueError("invalid action")
    return BY_LABEL[obj["action"]]


def _read(chunks, limit=MAX_RESPONSE):
    body = bytearray()
    for chunk in chunks:
        if len(body) + len(chunk) > limit:
            raise ValueError("oversize")
        body.extend(chunk)
    data = json.loads(body, object_pairs_hook=_unique)
    if not isinstance(data, dict):
        raise ValueError("invalid envelope")
    return data


def _cloud_result(data):
    [item] = data["choices"]
    msg = item["message"]
    [call] = msg["tool_calls"]
    if (
        item["finish_reason"] != "tool_calls"
        or msg.get("content")
        or msg.get("refusal")
        or call["type"] != "function"
        or call["function"]["name"] != "choose_next"
    ):
        raise ValueError("unexpected reply")
    return _parse(call["function"]["arguments"])


def _local_result(data):
    if data["done"] is not True or data.get("done_reason") == "length" or data["message"].get("tool_calls"):
        raise ValueError("unexpected reply")
    return _parse(data["message"]["content"])


def _usage(data, cloud):
    try:
        if cloud:
            return Usage(input=data["usage"]["prompt_tokens"], output=data["usage"]["completion_tokens"])
        return Usage(input=data["prompt_eval_count"], output=data["eval_count"])
    except (KeyError, TypeError, ValidationError):
        return None


def instructions(feedback: Feedback):
    # Re-validate at the only egress point, including models built with model_construct.
    clean = Feedback.model_validate(feedback.model_dump())
    return [
        {"role": "system", "content": PRIORITY_PROMPT if clean.preference else PROMPT},
        {"role": "user", "content": clean.message()},
    ]


def choose(
    ticket: Ticket, provider: str, config: Settings, *, transport: httpx.BaseTransport | None = None
) -> Choice:
    start = time.monotonic()
    cloud = provider == "cloud"
    model = config.cloud_model if cloud else config.ollama
    sent = False
    tokens = None

    def result(action=None, problem=None):
        price = None
        if cloud and config.price and tokens:
            cost = (config.price[0] * tokens.input + config.price[1] * tokens.output) / 1_000_000
            if math.isfinite(cost):
                price = cost
        return Choice(
            decisionId=ticket.id,
            action=action,
            problem=problem,
            model=model if sent else "",
            durationMs=round((time.monotonic() - start) * 1000),
            requested=sent,
            usage=tokens,
            costUsd=price,
        )

    if (cloud and not config.cloud_host) or (
        not cloud
        and (
            provider != "ollama"
            or not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,127}(?::[a-z0-9][a-z0-9._-]{0,127})?", model, re.I)
            or "cloud" in model.lower()
        )
    ):
        return result(problem="unavailable")
    messages = instructions(ticket.feedback)
    ranking = ticket.feedback.preference is not None
    if messages[1]["content"] != ticket.preview:
        return result(problem="invalid")
    # Pessimistic reservation before a generation, followed by actual token accounting.
    if ticket.remainingMs <= 0 or ticket.remainingTokens < RESERVE:
        return result(problem="budget")
    timeout = min(20.0, ticket.remainingMs / 1000)
    try:
        with httpx.Client(
            transport=transport, trust_env=False, follow_redirects=False, timeout=timeout
        ) as http:
            if cloud:
                sdk = openai.OpenAI(
                    api_key=config.cloud_key,
                    base_url=config.cloud_endpoint.removesuffix("/chat/completions"),
                    http_client=http,
                    max_retries=0,
                    timeout=timeout,
                )
                extra = {
                    "qwen-off": {"enable_thinking": False},
                    "deepseek-off": {"thinking": {"type": "disabled"}},
                }
                sent = True
                with sdk.chat.completions.with_streaming_response.create(
                    model=model,
                    messages=messages,
                    tools=[PRIORITY_TOOL if ranking else TOOL],
                    tool_choice="required",
                    parallel_tool_calls=False,
                    stream=False,
                    temperature=0,
                    max_tokens=MAX_OUTPUT,
                    extra_body=extra.get(config.thinking, {}),
                ) as response:
                    data = _read(response.iter_bytes())
            else:
                with http.stream("POST", "http://127.0.0.1:11434/api/show", json={"model": model}) as meta:
                    meta.raise_for_status()
                    info = _read(meta.iter_bytes(), 4_194_304)
                details = info.get("details")
                if (
                    not isinstance(details, dict)
                    or details.get("format") != "gguf"
                    or any(
                        k.lower().startswith("remote")
                        for d in [info, details, info.get("model_info")]
                        if isinstance(d, dict)
                        for k in d
                    )
                ):
                    return result(problem="unavailable")
                remaining = timeout - (time.monotonic() - start)
                if remaining <= 0:
                    return result(problem="timeout")
                sent = True
                with http.stream(
                    "POST",
                    "http://127.0.0.1:11434/api/chat",
                    timeout=remaining,
                    json={
                        "messages": messages,
                        "model": model,
                        "stream": False,
                        "think": False,
                        "format": PRIORITY_FORMAT if ranking else FORMAT,
                        "options": {"temperature": 0, "num_predict": MAX_OUTPUT},
                    },
                ) as response:
                    response.raise_for_status()
                    data = _read(response.iter_bytes())
            tokens = _usage(data, cloud)
            action = _cloud_result(data) if cloud else _local_result(data)
            if ranking and action not in (*ORDER, "review"):
                raise ValueError("unexpected priority action")
            if (time.monotonic() - start) > timeout:
                return result(action, problem="timeout")
            if tokens is None:
                return result(action, problem="unmetered")
            if tokens.input + tokens.output > ticket.remainingTokens:
                return result(action, problem="budget")
            return result(action)
    except (openai.APITimeoutError, httpx.TimeoutException, TimeoutError):
        return result(problem="timeout")
    except (openai.OpenAIError, httpx.HTTPError):
        return result(problem="unavailable")
    except (TypeError, ValueError, KeyError, IndexError, AttributeError, RecursionError):
        return result(problem="invalid")


RESERVE = 1200
