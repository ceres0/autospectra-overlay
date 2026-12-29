"""FastAPI loopback service. The optional task runtime has no access to the model adapter."""

from __future__ import annotations

import asyncio
import html
from contextlib import asynccontextmanager, suppress
from urllib.parse import quote

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import delete, select

from .config import WEB_BASE, Settings
from .database import Method, decode_method, make_engine, migrate, save_method, session_factory
from .planning import Planner, Problem
from .schemas import Methods, Plan, Planned, PlanRequest, Saved
from .tracing import LocalTraces

SECURITY = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; worker-src 'self' blob:; "
    "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
}


def problem(status: int, message: str, recommend: str | None = None) -> JSONResponse:
    data = {"error": message}
    if recommend:
        data["recommend"] = recommend
    return JSONResponse(data, status_code=status, headers=SECURITY)


class LocalBoundary:
    """Validate the real Host and Origin, including chunked bodies, before JSON parsing."""

    def __init__(self, app, port: int):
        self.app = app
        self.host = f"127.0.0.1:{port}"

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request = Request(scope)
        headers = request.headers
        origins = headers.getlist("origin")
        write = scope["method"] not in {"GET", "HEAD"}
        if (
            headers.getlist("host") != [self.host]
            or (write or origins)
            and origins != ["http://" + self.host]
        ):
            return await problem(403, "只允许本机同源请求。")(scope, receive, send)
        if scope["method"] in {"POST", "PUT", "PATCH"}:
            if (
                headers.get("content-type", "").split(";")[0].strip().lower() != "application/json"
                or headers.get("content-encoding", "identity").lower() != "identity"
            ):
                return await problem(415, "请提交未压缩的 JSON。")(scope, receive, send)
            limit = (
                16 * 1024 * 1024
                if scope["path"].startswith("/api/v2/sessions/") and scope["path"].endswith("/tasks")
                else 4096
            )
            chunks = bytearray()
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                block = message.get("body", b"")
                if len(chunks) + len(block) > limit:
                    return await problem(413, "请求超出本机服务上限。")(scope, receive, send)
                chunks.extend(block)
                if not message.get("more_body"):
                    break
            consumed = False

            async def body():
                nonlocal consumed
                if consumed:
                    return await receive()
                consumed = True
                return {"type": "http.request", "body": bytes(chunks), "more_body": False}

            reader = body
        else:
            reader = receive

        started = False

        async def secured(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                message["headers"] = [
                    h
                    for h in message["headers"]
                    if h[0].decode().lower() not in {n.lower() for n in SECURITY}
                ]
                message["headers"].extend((k.lower().encode(), v.encode()) for k, v in SECURITY.items())
            await send(message)

        try:
            await self.app(scope, reader, secured)
        except Exception:
            # Do not leak input, SQL, provider response text, stack traces or token values.
            if not started:
                return await problem(500, "本机服务异常，未完成操作。")(scope, reader, send)
            raise


def create_app(config: Settings | None = None, *, transport=None, enable_tasks: bool = True) -> FastAPI:
    cfg = config or Settings.from_env()
    engine = make_engine(cfg.url)
    sessions = session_factory(engine)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if cfg.migrate:
            migrate(engine)
        app.state.planner = Planner(cfg, transport)
        app.state.metrics = LocalTraces(cfg.trace_path)
        try:
            if enable_tasks:
                from .jobs import TaskService

                app.state.jobs = TaskService(cfg, sessions, model_transport=transport)
                await asyncio.to_thread(app.state.jobs.start)
            yield
        finally:
            if getattr(app.state, "jobs", None):
                await asyncio.to_thread(app.state.jobs.close)
            await app.state.planner.close()
            app.state.metrics.close()
            engine.dispose()

    app = FastAPI(
        title="AutoSpectra local service", version="2", docs_url=None, redoc_url=None, lifespan=lifespan
    )
    app.add_middleware(LocalBoundary, port=cfg.port)
    if enable_tasks:
        from .task_api import router

        app.include_router(router)

    @app.exception_handler(RequestValidationError)
    async def validation(_request: Request, _exc: RequestValidationError):
        if any(tuple(e["loc"][-2:]) == ("recovery", "brief") for e in _exc.errors()):
            return problem(400, "恢复偏好含未支持的词语。请用下方预设，不要填写编号、参数值或样本名称。")
        return problem(400, "请检查请求字段、步骤、数值或输入规模。")

    @app.exception_handler(Problem)
    async def failure(_request: Request, exc: Problem):
        return problem(exc.status, exc.message, exc.recommend)

    @app.get("/healthz", include_in_schema=False)
    def health():
        return {"ok": True, "tasks": enable_tasks}

    @app.get("/", include_in_schema=False)
    def root():
        return RedirectResponse(WEB_BASE)

    @app.get(WEB_BASE, include_in_schema=False)
    @app.get(WEB_BASE + "index.html", include_in_schema=False)
    def home():
        try:
            page = (cfg.dist / "index.html").read_text(encoding="utf-8")
        except FileNotFoundError:
            return problem(503, "未找到 Web 构建，请先运行 npm run build。")
        attrs = 'content="ollama"' if cfg.ollama else 'content="rules"'
        if cfg.cloud_host:
            attrs += f' data-cloud-host="{html.escape(cfg.cloud_host)}" data-cloud-model="{quote(cfg.cloud_model, safe="")}"'
        if enable_tasks:
            attrs += ' data-agent-service="v2"'
        meta = f'<meta name="autospectra-assistant" {attrs}>'
        return HTMLResponse(page.replace("</head>", meta + "</head>", 1))

    if (cfg.dist / "assets").is_dir():
        app.mount(WEB_BASE + "assets", StaticFiles(directory=cfg.dist / "assets"), name="assets")

    @app.post("/api/v1/plan", response_model=Planned)
    async def plan(body: PlanRequest, request: Request, response: Response):
        job = asyncio.create_task(request.app.state.planner.plan(body))
        try:
            while not job.done():
                await asyncio.wait({job}, timeout=0.2)
                if not job.done() and await request.is_disconnected():
                    raise Problem(499, "已取消规划。")
            planned, receipt = await job
        finally:
            if not job.done():
                job.cancel()
                with suppress(asyncio.CancelledError):
                    await job
        usage = receipt.usage
        with app.state.metrics.span(
            "model",
            tool=receipt.mode,
            calls=receipt.attempts,
            elapsed_ms=receipt.durationMs,
            tokens=usage.input + usage.output if usage else 0,
        ):
            response.headers["X-Analysis-Receipt"] = receipt.model_dump_json(exclude_none=True)
        return planned

    @app.get("/api/v1/methods", response_model=Methods)
    def methods():
        with sessions() as db:
            return Methods(
                methods=[decode_method(r) for r in db.scalars(select(Method).order_by(Method.id.desc()))]
            )

    @app.post("/api/v1/methods", response_model=Saved)
    def save(body: Plan, response: Response):
        with sessions.begin() as db:
            method, created = save_method(db, body)
            response.status_code = 201 if created else 200
            return Saved(method=method)

    @app.delete("/api/v1/methods/{identity}", status_code=204)
    def remove(identity: str):
        if (
            not identity.isascii()
            or not identity.isdecimal()
            or len(identity) > 16
            or identity.startswith("0")
            or int(identity) > 9007199254740991
        ):
            raise Problem(400, "方法编号无效。")
        with sessions.begin() as db:
            if not db.execute(delete(Method).where(Method.id == int(identity))).rowcount:
                raise Problem(404, "方法不存在。")
        return Response(status_code=204)

    return app
