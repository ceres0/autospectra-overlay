from __future__ import annotations

import json
import time
from decimal import Decimal
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import (
    JSON,
    BigInteger,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    create_engine,
    event,
    select,
)
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from sqlalchemy.pool import StaticPool

from .schemas import MethodView, Plan


def now() -> int:
    return time.time_ns() // 1_000_000


class Base(DeclarativeBase):
    pass


class Method(Base):
    __tablename__ = "methods"
    __table_args__ = {"sqlite_autoincrement": True}
    id: Mapped[int] = mapped_column(primary_key=True)
    parameters: Mapped[str] = mapped_column(Text, unique=True)
    createdAt: Mapped[int] = mapped_column(BigInteger)


class Workspace(Base):
    __tablename__ = "agent_sessions"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    created_at: Mapped[int] = mapped_column(BigInteger)


class Task(Base):
    __tablename__ = "agent_tasks"
    __table_args__ = (UniqueConstraint("session_id", "request_id"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("agent_sessions.id"), index=True)
    request_id: Mapped[str] = mapped_column(String(64))
    digest: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(24), index=True)
    created_at: Mapped[int] = mapped_column(BigInteger)
    updated_at: Mapped[int] = mapped_column(BigInteger)
    revision: Mapped[int]
    lease: Mapped[str | None] = mapped_column(String(64))
    expires: Mapped[int] = mapped_column(BigInteger)
    payload: Mapped[dict] = mapped_column(JSON)
    output: Mapped[dict] = mapped_column(JSON)
    decisions: Mapped[dict] = mapped_column(JSON)
    pending: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    message: Mapped[str] = mapped_column(Text)


class Entry(Base):
    __tablename__ = "agent_events"
    __table_args__ = (UniqueConstraint("task_id", "event_key"),)
    task_id: Mapped[str] = mapped_column(ForeignKey("agent_tasks.id", ondelete="CASCADE"), primary_key=True)
    seq: Mapped[int] = mapped_column(primary_key=True)
    event_key: Mapped[str] = mapped_column(String(120))
    body: Mapped[dict] = mapped_column(JSON)


def make_engine(url: str) -> Engine:
    kw = {"hide_parameters": True, "pool_pre_ping": True}
    if url.startswith("sqlite:"):
        kw["connect_args"] = {"check_same_thread": False, "timeout": 15}
        if url.endswith(":memory:"):
            kw["poolclass"] = StaticPool
    engine = create_engine(url, **kw)
    if engine.dialect.name == "sqlite":

        @event.listens_for(engine, "connect")
        def configure(db, _record):
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA busy_timeout=15000")
            db.execute("PRAGMA journal_mode=WAL")

    return engine


def migrate(engine: Engine):
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "migrations"))
    with engine.begin() as connection:
        cfg.attributes["connection"] = connection
        command.upgrade(cfg, "head")


def insert_once(db: Session, table, values: dict, keys: list[str]) -> bool:
    insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    result = db.execute(
        insert(table).values(**values).on_conflict_do_nothing(index_elements=keys).returning(table.id)
    )
    return result.scalar_one_or_none() is not None


def decode_method(row: Method) -> MethodView:
    return MethodView(id=row.id, createdAt=row.createdAt, plan=Plan.model_validate_json(row.parameters))


def method_key(plan: Plan) -> str:
    # Match JSON.stringify's decimal / exponent boundaries in the legacy unique key.
    def render(value):
        if not isinstance(value, float):
            return json.dumps(value, allow_nan=False)
        if not value:
            return "0"
        if 1e-6 <= abs(value) < 1e21:
            return format(Decimal(repr(value)), "f").removesuffix(".0")
        return repr(value).replace("e-0", "e-")

    return "{" + ",".join(f'"{k}":{render(v)}' for k, v in plan.model_dump().items()) + "}"


def save_method(db: Session, plan: Plan) -> tuple[MethodView, bool]:
    params = method_key(plan)
    existing = db.scalar(select(Method).filter_by(parameters=params))
    if existing:
        return decode_method(existing), False
    added = insert_once(db, Method, {"parameters": params, "createdAt": now()}, ["parameters"])
    return decode_method(db.scalars(select(Method).filter_by(parameters=params)).one()), added


def session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(engine, expire_on_commit=False)
