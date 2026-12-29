"""Optional Celery worker. Broker never transports prompts, samples, results or credentials."""

from functools import lru_cache

from celery import Celery

from .config import Settings
from .database import make_engine, session_factory


@lru_cache
def broker(url: str) -> Celery:
    service = Celery("autospectra", broker=url or "memory://")
    service.conf.update(
        task_ignore_result=True,
        task_serializer="json",
        accept_content=["json"],
        task_acks_late=True,
        task_reject_on_worker_lost=True,
        worker_prefetch_multiplier=1,
        task_send_sent_event=False,
        broker_connection_timeout=3,
        broker_transport_options={
            "visibility_timeout": 180,
            "socket_connect_timeout": 3,
            "socket_timeout": 3,
        },
    )
    return service


celery = broker(Settings.from_env().broker_url)


@celery.task(name="autospectra.run", ignore_result=True)
def run(identity: str):
    from .jobs import TaskService

    cfg = Settings.from_env()
    engine = make_engine(cfg.url)
    try:
        service = TaskService(cfg, session_factory(engine))
        try:
            service.run(identity)
        finally:
            service.close()
    finally:
        engine.dispose()
