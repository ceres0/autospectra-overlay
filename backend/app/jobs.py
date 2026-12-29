"""Durable job ownership and human decisions, shared by in-process and Celery execution."""

from __future__ import annotations

import hashlib
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from uuid import uuid4

from langgraph.types import Command
from langsmith import tracing_context
from sqlalchemy import and_, delete, or_, select
from sqlalchemy.orm import Session, sessionmaker

from .checkpoints import open_saver
from .config import Settings
from .database import Entry, Task, Workspace, insert_once, now
from .decisions import Authorize, Choice, Ticket
from .feedback_model import choose
from .flow import Context, Limits, build_graph, initial, public_output, thread_config
from .planning import Problem
from .preferences import Recovery
from .schemas import AnalysisInput, CreateTask, Event, Respond, RevisionGrant, TaskInfo, TaskView
from .tracing import LocalTraces

TERMINAL = {"succeeded", "review", "failed", "cancelled"}


def info(task: Task) -> TaskInfo:
    return TaskInfo(
        id=task.id,
        sessionId=task.session_id,
        status=task.status,
        revision=task.revision,
        createdAt=task.created_at,
        updatedAt=task.updated_at,
        initialPlan=task.payload["plan"],
        policy=task.payload.get("policy", "deterministic"),
        cadence=task.payload.get("cadence", "branch"),
        recovery=task.payload.get("recovery"),
        grant=task.payload.get("grant"),
        canRecover=task.status in {"running", "queued"} and task.expires <= now(),
    )


def get_task(db: Session, sid: str, identity: str, *, lock=False) -> Task:
    q = select(Task).where(Task.session_id == sid, Task.id == identity)
    task = db.scalar(q.with_for_update() if lock else q)
    if not task:
        raise Problem(404, "找不到此会话中的任务。")
    return task


def events(db: Session, identity: str, after: int = 0) -> list[Event]:
    entries = db.scalars(
        select(Entry).where(Entry.task_id == identity, Entry.seq > after).order_by(Entry.seq)
    )
    return [Event.model_validate(r.body) for r in entries]


def append(db: Session, task: Task, key: str, body: dict):
    if db.scalar(select(Entry.seq).where(Entry.task_id == task.id, Entry.event_key == key)) is not None:
        return
    task.revision += 1
    task.updated_at = now()
    record = Event(seq=task.revision, at=task.updated_at, **body)
    db.add(Entry(task_id=task.id, seq=record.seq, event_key=key, body=record.model_dump(exclude_none=True)))


def transition(db: Session, task: Task, status: str, message: str):
    task.status = status
    task.message = message
    append(
        db,
        task,
        "status:" + str(task.revision + 1),
        {"kind": status, "message": message, "step": task.output.get("steps", 0)},
    )


class LeaseLost(Exception):
    pass


class TaskService:
    def __init__(
        self,
        config: Settings,
        sessions: sessionmaker[Session],
        dispatch: Callable[[str], None] | None = None,
        *,
        model_transport=None,
    ):
        self.config = config
        self.model_transport = model_transport
        self.sessions = sessions
        self.stack = ExitStack()
        self.saver = open_saver(self.stack, config.checkpoint_url, setup=config.migrate)
        self.graph = build_graph(self.saver)
        self.traces = LocalTraces(config.trace_path)
        self.pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="agent")
        self.dispatch = dispatch or self._enqueue
        self._guard = threading.RLock()
        self.lease_ms = int((config.timeout_seconds + 30) * 1000)

    @contextmanager
    def tx(self, write=False):
        # SQLite has no row locks. Serialize writers before reading a revision,
        # including across processes. PostgreSQL paths use SELECT FOR UPDATE.
        with self._guard, self.sessions.begin() as db:
            if write and db.get_bind().dialect.name == "sqlite":
                db.connection().exec_driver_sql("BEGIN IMMEDIATE")
            yield db

    def start(self):
        with self.tx() as db:
            pending = list(
                db.scalars(
                    select(Task.id).where(
                        or_(Task.status == "queued", and_(Task.status == "running", Task.expires <= now()))
                    )
                )
            )
        for task_id in pending:
            self.dispatch(task_id)

    def close(self):
        self.pool.shutdown(wait=True, cancel_futures=True)
        self.traces.close()
        self.stack.close()

    def _enqueue(self, identity: str):
        # In Compose only the API shares Ollama's loopback address. A local
        # model task uses this bounded pool even when the broker is enabled.
        local = False
        if self.config.broker_url:
            with self.tx() as db:
                job = db.get(Task, identity)
                local = bool(job and job.payload.get("policy") == "ollama")
        if not self.config.broker_url or local:
            self.pool.submit(self.run, identity)
            return
        from .worker import broker

        try:
            broker(self.config.broker_url).send_task("autospectra.run", args=[identity], retry=False)
        except Exception:
            # No local fallback on broker failure. The queued task is recoverable.
            with self.tx(True) as db:
                task = db.get(Task, identity, with_for_update=True)
                if task and task.status == "queued":
                    task.expires = 0
                    transition(db, task, "queued", "队列暂不可用，请恢复队列后重试。")

    def create(self, sid: str, request: CreateTask) -> tuple[TaskView, bool]:
        data = request.analysis
        if request.policy == "deterministic" and request.cadence == "step":
            raise Problem(400, "规则策略不使用逐步模型选择。")
        if (request.recovery is not None) != (request.cadence == "hybrid"):
            raise Problem(400, "恢复要求仅用于按偏好选择模式，请一并提交。")
        if request.policy == "cloud" and not self.config.cloud_host:
            raise Problem(503, "云端尚未启用，可改选本机确定性策略。")
        if request.policy == "ollama" and not self.config.ollama:
            raise Problem(503, "本机模型尚未配置，可改选确定性策略。")
        tag = "" if request.policy == "deterministic" else f":{request.policy}:{request.cadence}"
        if request.recovery:
            tag += ":recovery:" + request.recovery.model_dump_json()
        if request.grant:
            tag += ":grant:" + request.grant.model_dump_json()
        digest = hashlib.sha256((data.model_dump_json() + tag).encode()).hexdigest()
        timestamp = now()
        with self.tx(True) as db:
            insert_once(db, Workspace, {"id": sid, "created_at": timestamp}, ["id"])
            created = insert_once(
                db,
                Task,
                dict(
                    id=uuid4().hex,
                    session_id=sid,
                    request_id=request.requestId,
                    digest=digest,
                    status="queued",
                    created_at=timestamp,
                    updated_at=timestamp,
                    revision=0,
                    expires=timestamp + 15000,
                    payload={
                        **data.model_dump(),
                        "policy": request.policy,
                        "cadence": request.cadence,
                        "recovery": request.recovery.model_dump() if request.recovery else None,
                        "grant": request.grant.model_dump() if request.grant else None,
                    },
                    output={"steps": 0, "retries": 0, "replans": 0, "snapshots": []},
                    decisions={},
                    pending=None,
                    message="已排队。",
                ),
                ["session_id", "request_id"],
            )
            task = db.scalars(select(Task).filter_by(session_id=sid, request_id=request.requestId)).one()
            if task.digest != digest:
                raise Problem(409, "请求编号已用于不同输入，未启动新任务。")
            if created:
                transition(db, task, "queued", "本机闭环任务已排队。")
            identity = task.id
        if created:
            self.dispatch(identity)
        return self.view(sid, identity), created

    def view(self, sid: str, identity: str) -> TaskView:
        with self.tx() as db:
            task = get_task(db, sid, identity)
            return TaskView(
                **info(task).model_dump(), **task.output, message=task.message, events=events(db, identity)
            )

    def list(self, sid: str) -> list[TaskInfo]:
        with self.tx() as db:
            rows = db.scalars(
                select(Task)
                .filter_by(session_id=sid)
                .order_by(Task.created_at.desc(), Task.id.desc())
                .limit(50)
            )
            return [info(t) for t in rows]

    def stream(self, sid: str, identity: str, after: int):
        with self.tx() as db:
            task = get_task(db, sid, identity)
            return events(db, identity, after), task.status

    def cancel(self, sid: str, identity: str):
        with self.tx(True) as db:
            task = get_task(db, sid, identity, lock=True)
            if task.status not in TERMINAL:
                task.payload = self._strip_input(task.payload)
                task.pending = None
                task.output = {**task.output, "proposal": None, "turn": None, "consulting": False}
                transition(db, task, "cancelled", "已取消，不会载入后续结果。")
        return self.view(sid, identity)

    @staticmethod
    def _strip_input(data):
        return {k: data[k] for k in ("plan", "policy", "cadence", "recovery", "grant") if k in data}

    def respond(self, sid: str, identity: str, decision: Respond):
        queue = False
        with self.tx(True) as db:
            task = get_task(db, sid, identity, lock=True)
            prior = task.decisions.get(decision.decisionId)
            if prior is not None:
                if prior != decision.action:
                    raise Problem(409, "此建议已经确认，不能重复更改决定。")
            elif (
                task.status != "waiting"
                or not task.output.get("proposal")
                or task.output["proposal"]["id"] != decision.decisionId
            ):
                raise Problem(409, "建议已过期，请刷新当前任务。")
            else:
                task.decisions = {**task.decisions, decision.decisionId: decision.action}
                task.pending = decision.model_dump()
                task.expires = now() + 15000
                append(
                    db,
                    task,
                    "decision:" + decision.decisionId,
                    {
                        "kind": "decision",
                        "message": "已确认调整。" if decision.action == "approve" else "选择保留原方案。",
                    },
                )
                transition(db, task, "queued", "正在从确认点继续。")
                queue = True
        if queue:
            self.dispatch(identity)
        return self.view(sid, identity)

    def _meter(self, source: str, result: Choice):
        usage = result.usage
        with self.traces.span(
            "model",
            tool=source,
            calls=int(result.requested),
            elapsed_ms=result.durationMs,
            tokens=usage.input + usage.output if usage else 0,
        ):
            pass
        return result

    def _local_choice(self, ticket: Ticket):
        return self._meter("ollama", choose(ticket, "ollama", self.config, transport=self.model_transport))

    def consult(self, sid: str, identity: str, auth: Authorize) -> TaskView:
        # A cloud turn is a durable outbox reservation. A previously claimed
        # turn must never be sent again, including after a server restart.
        key = "model:" + auth.decisionId
        with self.tx(True) as db:
            task = get_task(db, sid, identity, lock=True)
            existing = task.decisions.get(key)
            if existing in {"ask", "stop"}:
                if existing != auth.command:
                    raise Problem(409, "本轮决定已结束，不能更改。")
                already = True
            else:
                already = False
                if (
                    task.payload.get("policy") != "cloud"
                    or task.status != "waiting"
                    or not task.output.get("turn")
                ):
                    raise Problem(409, "没有正在等待的云端决策。")
                ticket = Ticket.model_validate(task.output["turn"])
                if ticket.id != auth.decisionId:
                    raise Problem(409, "预览已过期，请刷新。")
                if auth.command == "ask":
                    if existing:
                        raise Problem(409, "本轮已请求过模型。请刷新或停止，避免重复计费。")
                    if (
                        not self.config.cloud_host
                        or auth.host != self.config.cloud_host
                        or auth.model != self.config.cloud_model
                        or auth.preview != ticket.preview
                        or ticket.feedback.message() != ticket.preview
                    ):
                        raise Problem(403, "请核对本次反馈、主机和模型，再确认发送。")
                    task.decisions = {**task.decisions, key: "claimed"}
                    task.output = {**task.output, "consulting": True}
                    append(
                        db,
                        task,
                        "reserved:" + ticket.id,
                        {"kind": "consult", "message": "本轮状态已获单次外发授权。"},
                    )
                else:
                    task.decisions = {**task.decisions, key: "stopping"}
        if already:
            return self.view(sid, identity)
        if auth.command == "ask":
            reply = self._meter(
                "cloud", choose(ticket, "cloud", self.config, transport=self.model_transport)
            )
        else:
            reply = Choice(decisionId=ticket.id, problem="declined", requested=False, durationMs=0)
        with self.tx(True) as db:
            task = get_task(db, sid, identity, lock=True)
            claim = "claimed" if auth.command == "ask" else "stopping"
            if (
                task.status != "waiting"
                or task.decisions.get(key) != claim
                or (task.output.get("turn") or {}).get("id") != ticket.id
            ):
                raise Problem(409, "任务已变更，本次结果未应用。")
            task.decisions = {**task.decisions, key: auth.command}
            task.pending = reply.model_dump()
            task.output = {**task.output, "consulting": False, "turn": None}
            task.expires = now() + 15000
            transition(db, task, "queued", "从反馈决策点继续，等待本机校验。")
        self.dispatch(identity)
        return self.view(sid, identity)

    def recover(self, sid: str, identity: str):
        with self.tx(True) as db:
            task = get_task(db, sid, identity, lock=True)
            if not info(task).canRecover:
                raise Problem(409, "任务仍在运行、等待确认或已结束。")
            task.lease = None
            task.expires = now() + 15000
            transition(db, task, "queued", "请求从最近检查点恢复。")
        self.dispatch(identity)
        return self.view(sid, identity)

    def erase(self, sid: str, identity: str):
        with self.tx(True) as db:
            task = get_task(db, sid, identity, lock=True)
            if task.status not in TERMINAL or (task.lease and task.expires > now()):
                raise Problem(409, "请先结束运行，再清除任务。")
            self.saver.delete_thread(identity)
            db.execute(delete(Entry).where(Entry.task_id == identity))
            db.delete(task)

    def run(self, identity: str) -> bool:
        """Idempotent worker entry. Celery receives this opaque ID only."""
        lease = uuid4().hex
        with self.tx(True) as db:
            task = db.get(Task, identity, with_for_update=True)
            if not task or task.status not in {"queued", "running"}:
                return False
            if task.status == "running" and task.expires > now():
                return False
            policy = task.payload.get("policy", "deterministic")
            cadence = task.payload.get("cadence", "branch")
            recovery = (
                Recovery.model_validate(task.payload["recovery"]) if task.payload.get("recovery") else None
            )
            grant = (
                RevisionGrant.model_validate(task.payload["grant"]) if task.payload.get("grant") else None
            )
            data = AnalysisInput.model_validate(
                {k: task.payload[k] for k in ("plan", "curves", "viewport")}
            )
            pending = task.pending
            task.lease = lease
            task.expires = now() + self.lease_ms
            transition(db, task, "running", "执行本机工具。")

        def cancelled():
            with self.tx() as db:
                return (
                    db.scalar(
                        select(Task.id).where(
                            Task.id == identity, Task.lease == lease, Task.status == "running"
                        )
                    )
                    is None
                )

        def emit(key, body):
            with self.tx(True) as db:
                target = db.get(Task, identity, with_for_update=True)
                if not target or target.lease != lease or target.status != "running":
                    raise LeaseLost()
                append(db, target, key, body)
            self.traces.event(body)

        try:
            with self.traces.span("running"), tracing_context(enabled=False):
                result = self._execute(
                    identity, data, pending, cancelled, emit, policy, cadence, recovery, grant
                )
        except LeaseLost:
            result = None
        except Exception:
            # Do not log checkpoint payloads or driver exceptions. An interrupted
            # tool may be resumed explicitly using the same durable task.
            with self.tx(True) as db:
                task = db.get(Task, identity, with_for_update=True)
                if task and task.lease == lease:
                    task.lease = None
                    task.expires = 0
                    if task.status == "running":
                        task.message = "工作进程中断，可从检查点恢复。"
                        append(
                            db,
                            task,
                            "recoverable:" + str(task.revision),
                            {"kind": "recovery", "message": task.message},
                        )
            return False
        with self.tx(True) as db:
            task = db.get(Task, identity, with_for_update=True)
            if not task or task.lease != lease:
                return False
            task.lease = None
            task.expires = 0
            if task.status != "running" or result is None:
                return False
            task.output = public_output(result)
            task.pending = None
            status = result["status"]
            if status in TERMINAL:
                # Durable results use ordinals; raw signal arrays are not kept after completion.
                task.payload = self._strip_input(task.payload)
            transition(db, task, status, result["message"])
        self.traces.event({"kind": status, "step": result["steps"]})
        return True

    def _execute(self, identity, data, pending, cancelled, emit, policy, cadence, recovery, grant):
        config = thread_config(identity)
        latest = self.graph.get_state(config)
        ctx = Context(
            data,
            limits=Limits(
                seconds=self.config.timeout_seconds,
                max_decisions=self.config.decision_calls,
                max_tokens=self.config.decision_tokens,
                max_replans=3 if grant else 2,
            ),
            policy=policy,
            cadence=cadence,
            recovery=recovery,
            grant=grant,
            decide=self._local_choice if policy == "ollama" else None,
            emit=emit,
            cancelled=cancelled,
        )
        state = latest.values or {}
        ctx.carried = state.get("elapsed", 0)
        if not state:
            start = initial(data)
        elif latest.interrupts:
            if (
                not pending
                or (state.get("turn") or state.get("proposal") or {}).get("id") != pending["decisionId"]
            ):
                return state
            start = Command(resume=pending)
        elif latest.next:
            start = None
        else:
            return state
        out = self.graph.invoke(start, config, context=ctx, durability="sync")
        if out.get("status") not in TERMINAL | {"waiting"}:
            raise RuntimeError("Unexpected workflow state")
        return out
