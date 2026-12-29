from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
WEB_BASE = "/autospectra-overlay/"


@dataclass(frozen=True)
class Settings:
    root: Path = ROOT
    port: int = 3210
    url: str = field(default_factory=lambda: f"sqlite:///{ROOT}/methods.sqlite", repr=False)
    checkpoints: str | None = field(default=None, repr=False)
    ollama: str = ""
    cloud_enabled: bool = False
    cloud_endpoint: str = field(default="", repr=False)
    cloud_key: str = field(default="", repr=False)
    cloud_model: str = "qwen3.8-flash"
    thinking: str = "default"
    price: tuple[float, float] | None = None
    broker_url: str = field(default="", repr=False)
    trace_path: str = ""
    migrate: bool = True
    timeout_seconds: float = 60.0
    max_model_tokens: int = 2048
    max_model_calls: int = 2
    decision_calls: int = 10
    decision_tokens: int = 10_000

    @property
    def dist(self) -> Path:
        return self.root / "dist"

    @property
    def checkpoint_url(self) -> str:
        if self.checkpoints:
            return self.checkpoints
        if self.url.startswith("postgresql+psycopg://"):
            return self.url.replace("postgresql+psycopg://", "postgresql://", 1)
        path = self.url.removeprefix("sqlite:///")
        return path if path == ":memory:" else path + ".checkpoints"

    @property
    def cloud_host(self) -> str | None:
        import re

        if not self.cloud_enabled or not self.cloud_key:
            return None
        try:
            u = urlsplit(self.cloud_endpoint)
            if u.port == 0:
                return None
        except ValueError:
            return None
        if (
            u.scheme != "https"
            or u.username
            or u.password
            or u.query
            or u.fragment
            or not re.fullmatch(r"[A-Za-z0-9.-]+(?::[0-9]+)?", u.netloc)
            or not u.path.endswith("/chat/completions")
            or not re.fullmatch(r"[A-Za-z0-9._:/-]{1,160}", self.cloud_model)
            or not re.fullmatch(r"[!-~]+", self.cloud_key)
            or self.cloud_model == self.cloud_key
            or self.thinking not in {"default", "qwen-off", "deepseek-off"}
        ):
            return None
        return u.netloc.lower()

    @classmethod
    def from_env(cls) -> Settings:
        import math

        from dotenv import dotenv_values

        # Never load an API key from a frontend Vite variable.
        local = dotenv_values(ROOT / ".env.assistant.local", interpolate=False)

        def get(name: str, default: str = "") -> str:
            return os.environ.get(name, local.get(name, default) or "").strip()

        path = get("ASSISTANT_DB", "methods.sqlite")
        filename = path if path == ":memory:" else str((ROOT / path).resolve())
        url = get("ASO_DATABASE_URL") or f"sqlite:///{filename}"
        if url.startswith("postgresql://"):
            url = url.replace("postgresql://", "postgresql+psycopg://", 1)
        if not url.startswith(("sqlite:///", "postgresql+psycopg://")):
            raise ValueError("仅支持 SQLite 和 PostgreSQL。")
        port = int(get("ASSISTANT_PORT", "3210"))
        if not 1024 <= port <= 65535:
            raise ValueError("ASSISTANT_PORT 应在 1024 到 65535 之间。")

        def budget(key: str, default: int, low: int, high: int):
            value = int(get(key, str(default)))
            if not low <= value <= high:
                raise ValueError(f"{key} 应在 {low} 到 {high} 之间。")
            return value

        price = None
        try:
            pair = (float(get("ASO_CLOUD_INPUT_USD_PER_M")), float(get("ASO_CLOUD_OUTPUT_USD_PER_M")))
            if all(math.isfinite(n) and n >= 0 for n in pair):
                price = pair
        except ValueError:
            pass
        return cls(
            port=port,
            url=url,
            ollama=get("OLLAMA_MODEL"),
            cloud_enabled=get("ASO_CLOUD_ENABLED") == "1",
            cloud_endpoint=get("ASO_CLOUD_ENDPOINT"),
            cloud_model=get("ASO_CLOUD_MODEL", "qwen3.8-flash"),
            cloud_key=os.environ.get("ASO_CLOUD_API_KEY", "").strip(),
            thinking=get("ASO_CLOUD_THINKING", "default") or "default",
            price=price,
            broker_url=get("ASO_REDIS_URL"),
            trace_path=get("ASO_TRACE_PATH"),
            migrate=get("ASO_AUTO_MIGRATE", "1") == "1",
            timeout_seconds=budget("ASO_TASK_TIMEOUT", 60, 1, 300),
            max_model_tokens=budget("ASO_MAX_MODEL_TOKENS", 2048, 64, 8192),
            max_model_calls=budget("ASO_MAX_MODEL_CALLS", 2, 1, 2),
            decision_calls=budget("ASO_DECISION_CALLS", 10, 1, 16),
            decision_tokens=budget("ASO_DECISION_TOKENS", 10_000, 1200, 32_000),
        )
